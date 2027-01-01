# How booking works

This page explains how a seat goes from free to sold, and why it can never be sold twice or bought by someone else while a buyer is paying. For the rest of the system, see [Architecture](architecture.md). To run it, see the [README](../README.md).

## Contents

- [The problem](#the-problem)
- [What protects a seat at each moment](#what-protects-a-seat-at-each-moment)
- [The whole flow](#the-whole-flow)
- [What the buyer sees](#what-the-buyer-sees)
- [Step 1: reserve](#step-1-reserve)
- [Step 2: pay](#step-2-pay)
- [Safe retries](#safe-retries)
- [What happens when things go wrong](#what-happens-when-things-go-wrong)
- [When Redis fails](#when-redis-fails)
- [The rules, and what proves them](#the-rules-and-what-proves-them)
- [Known limits](#known-limits)

## The problem

Asha and Ben both see that seat B7 is free. If the system checks the seat and then sells it in two separate steps, this can happen:

1. Asha's request checks B7: free.
2. Ben's request checks B7: also free.
3. Asha buys B7.
4. Ben buys B7. The seat is sold twice.

There is a second problem, even without a double sale. Asha picks B7 and takes a minute to pay. Meanwhile Ben buys it, and Asha loses a seat she was already paying for.

## What protects a seat at each moment

| Moment | What protects the seat | For how long |
| --- | --- | --- |
| **Choosing** | Nothing. Looking at seats doesn't block them | |
| **Reserved** | A lock in Redis that belongs to one buyer | 10 minutes, then it deletes itself |
| **Paying** | A hold in PostgreSQL that belongs to one booking | 2 minutes, usually released much sooner |
| **Sold** | The seat's row in PostgreSQL has the status `BOOKED` | For good |

The two databases have different jobs:

- **Redis** answers "is someone buying this seat right now?" It is fast and deletes old locks by itself, but it keeps them only in memory, so they can be lost.
- **PostgreSQL** decides who owns a seat. If Redis loses its locks or is down, PostgreSQL still sells each seat only once.

## The whole flow

```mermaid
sequenceDiagram
    actor A as Asha
    actor B as Ben
    participant API as Backend
    participant R as Redis
    participant D as PostgreSQL
    participant P as Simulated payment

    A->>API: Reserve B7
    API->>R: Lock B7 for 10 minutes
    API->>D: Is B7 unsold?
    API-->>A: Reserved, 600 seconds left

    B->>API: Reserve B7
    API->>R: Lock B7
    R-->>API: Someone else has it
    API-->>B: B7 can't be booked now

    A->>API: Pay for B7
    API->>R: Does anyone else have B7? No
    API->>D: Hold B7
    API->>P: Charge
    alt Payment succeeds
        API->>D: Mark B7 as sold
        API-->>A: Booked
    else Payment fails
        API->>D: Release the hold
        API-->>A: Payment failed. B7 is still reserved, so she can try again
    end
```

Ben isn't told that B7 is only reserved. He sees the same message as for a sold seat: "Seat B7 can't be booked now. It has already been booked or purchased." If Asha doesn't pay, B7 becomes available again on his map.

## What the buyer sees

1. **Choose:** the buyer picks up to 10 seats on the map and clicks "Reserve".
2. **Reserved:** the page counts down from 10:00 and offers "Pay" and "Cancel reservation". The seats can't be changed during this time.
3. **Booked:** after a successful payment, the page shows the booking.

| Situation | What the page does |
| --- | --- |
| Someone else took a seat first | Says that the seat can't be booked now, and keeps the other seats selected |
| The time runs out | Says that the reservation was cancelled. Seats that are still free stay selected, so they can be reserved again; any others are named as already booked or purchased |
| The page was frozen or asleep past the end | Shows the same message as soon as it wakes up. Clicking "Pay" at that moment charges nothing |
| The payment fails | Says so and keeps the countdown running, so the buyer can try again |
| The buyer refreshes the page | Continues the same reservation and countdown |
| The answer to a payment gets lost, even with a refresh | Offers "Check again", which finds the original booking instead of paying twice |
| Redis is down | Says that seats can't be held at the moment, and still lets the buyer pay |

The countdown on the page is only for the buyer. The backend ends the reservation by itself, whatever the page does. The code is in [useReservation.ts](../frontend/src/useReservation.ts), [useBooking.ts](../frontend/src/useBooking.ts) and [App.tsx](../frontend/src/App.tsx).

## Step 1: reserve

```bash
curl -X PUT localhost:3000/api/v1/reservations/11111111-1111-4111-8111-111111111111 \
  -H 'Content-Type: application/json' \
  -d '{"seats": ["B7", "B8"]}'
```

```json
{ "id": "11111111-1111-4111-8111-111111111111", "seats": ["B7", "B8"], "secondsLeft": 600 }
```

The code is in [reservations.service.ts](../api/src/reservations/reservations.service.ts) and the [Redis adapter](../api/src/reservations/infrastructure/persistence/redis/repositories/seat-lock.repository.ts).

### One lock per seat

Each reserved seat has one key in Redis, such as `seat-lock:B7`. Its value is the id of the reservation that owns it. This is the heart of it:

```text
SET seat-lock:B7 <reservation id> NX EX 600
```

- **`NX`** creates the lock only if it doesn't exist yet. When two buyers try at the same moment, one succeeds.
- **`EX 600`** makes Redis delete the lock after 600 seconds.

### All seats, or none

An order can have several seats, so checking and locking them runs as one short script inside Redis. Redis finishes a script before it does anything else, so nobody can get in between. If one seat is taken, none are locked.

### When the buyer freezes or leaves

Nobody has to notice that a buyer has gone. Redis counts the 10 minutes, not the buyer's page, so the seats become free even if:

- the page freezes or the laptop goes to sleep
- the buyer closes the tab, or walks away and leaves it open
- the backend crashes

Sending the same reservation again returns the time that is left. It never adds more, so an open page can't keep a seat forever.

### Lock first, then check for a sale

After locking, the backend asks PostgreSQL whether the seats are still unsold. The order matters. If it checked first, a seat could be sold between the check and the lock, and the buyer would reserve a seat that is already gone. If a seat turns out to be sold, the locks are removed again.

### Cancel

```bash
curl -X DELETE 'localhost:3000/api/v1/reservations/11111111-1111-4111-8111-111111111111?seats=B7,B8'
```

A lock is removed only if it still belongs to that reservation. Otherwise a late cancel could remove the lock of the next buyer.

## Step 2: pay

```bash
curl -X POST localhost:3000/api/v1/bookings \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: my-first-booking' \
  -d '{"userId": "user-1", "seats": ["B7", "B8"], "reservationId": "11111111-1111-4111-8111-111111111111"}'
```

The steps are in [bookings.service.ts](../api/src/bookings/bookings.service.ts) and the database work in the [relational booking repository](../api/src/bookings/infrastructure/persistence/relational/repositories/booking.repository.ts). It uses TypeORM; the SQL below shows what it does, in shortened form.

### Refuse seats that someone else reserved

The backend first asks Redis who has the seats. If anyone else has reserved one of them, nothing is booked or charged.

A missing lock is not a reason to refuse. A buyer whose 10 minutes just ran out can still pay if nobody else has taken the seats, and sales can continue while Redis is down. The next step makes this safe.

### Hold the seats

```sql
WITH picked AS (
  SELECT id
  FROM tickets
  WHERE label = ANY($1)
    AND (status = 'AVAILABLE' OR (status = 'HELD' AND held_until < now()))
  ORDER BY id
  FOR UPDATE
)
UPDATE tickets t
SET status = 'HELD',
    booking_id = $2,
    held_until = $3
FROM picked
WHERE t.id = picked.id
RETURNING t.label;
```

- `FOR UPDATE` locks the chosen rows, so no other transaction can take them. `$3` is 2 minutes from now.
- A second buyer who wants the same seat waits for the first, usually a few milliseconds. PostgreSQL then checks the seat again, sees that it's held and leaves it out.
- `ORDER BY id` makes every booking lock rows in the same order. Without it, two buyers with overlapping seats could each wait for the other (a deadlock).
- If fewer seats come back than requested, the whole transaction is rolled back. A customer never gets part of an order.

`SKIP LOCKED` would avoid the wait, but it treats a locked seat as taken even if that booking then falls through. Two buyers with overlapping seats could both be turned away, leaving the seat unsold.

### Charge, then confirm

The payment happens between two short transactions, so a slow payment never keeps rows locked. Afterwards, the seats are sold only if this booking still holds them:

```sql
UPDATE tickets
SET status = 'BOOKED', held_until = NULL
WHERE booking_id = $1 AND status = 'HELD';
```

These rows are locked in the same order as before. The number of updated rows must match the number of seats ordered. If it doesn't, the hold ran out and someone else took a seat, so the booking fails and the payment is refunded.

If the payment fails, the hold in PostgreSQL is released but the reservation in Redis stays. The buyer can try again for the rest of the 10 minutes.

## Safe retries

Networks lose replies, so both steps can be repeated without harm:

- **Reserving:** the page makes up the reservation id. Sending it again returns the same reservation, instead of saying that the buyer's own seats are taken.
- **Paying:** the `Idempotency-Key` header is the same on every retry. The key is unique in the `bookings` table, so a repeat gets the original answer instead of a second booking. If the first request is still running, the repeat is told so. The order is stored with the key, and the key is refused if it's reused for a different order.

## What happens when things go wrong

| Situation | Result |
| --- | --- |
| Two people want the same seat | One gets it. The other is told it can't be booked, before any payment |
| The buyer freezes, or leaves the page open | The seats are free again after 10 minutes |
| The payment fails | The seats stay reserved for the rest of the 10 minutes |
| The buyer pays late, and nobody took the seats | The booking succeeds |
| The buyer pays late, and someone else has the seats | The booking is refused and nothing is charged |
| A double click, or a retry after a lost reply | One reservation and one booking |
| Too many people at once | Some requests are refused with "try again"; nothing is booked or charged for them |
| PostgreSQL is down | Nothing is sold. Requests get "try again" at once, and the page shows the last known seats with a warning |
| PostgreSQL fails after the payment but before the sale is recorded | The backend still tries, even if it has stopped sending other requests there. If that fails too, the payment needs a refund, as in the crash below |
| Redis is down | Sales continue without reservations, and `secondsLeft` is `null`. PostgreSQL still sells each seat once |
| Redis stops or loses its locks after a buyer has reserved | The buyer can still pay, but someone else may be faster. Whoever comes second is refused and not charged |
| Redis is connected but doesn't answer | The first requests wait for up to 1 second. After that, it counts as down |
| The buyer cancels while the backend can't reach Redis | The buyer can go on, but the seats may stay reserved until the 10 minutes end |
| The backend crashes during payment | The hold runs out after 2 minutes, and the reservation at the end of its 10 minutes |
| The backend crashes after payment but before confirming | Same as above, but the payment needs a refund. A real system would find these by comparing bookings with the provider's records; that isn't built |
| The backend freezes in the middle of a transaction | PostgreSQL ends that transaction after 2 seconds and frees its rows |
| The payment succeeds after the hold was lost | The booking fails and the payment is refunded |

## When Redis fails

Redis only helps, so losing it must not stop sales or slow them down:

- **Redis is down:** the backend doesn't wait for it. It treats every seat as not reserved and lets PostgreSQL decide.
- **Redis is frozen:** it is connected but never answers, which is harder to notice. The backend waits for 1 second, drops the connection and then treats Redis as down. In a check with Redis frozen for 12 seconds, 1 of 195 requests had to wait.
- **Redis is back:** the backend reconnects by itself, and new reservations are kept for 10 minutes again.

What is lost in the meantime is the promise that nobody else can take the seats while a buyer is paying. What is never lost is that each seat is sold once. If Redis is down when a buyer reserves, the page says that it can't hold the seats and that they should pay soon. If Redis fails later, the buyer finds out only if someone else was faster, and isn't charged.

The limit of 1 second is a balance. A shorter one would also run out when the backend itself is busy, and it would then ignore reservations although Redis is fine.

## The rules, and what proves them

The end-to-end tests use a real PostgreSQL and a real Redis, because their locks are what matters. Run them with `npm run test:e2e`.

| Rule | Proved by |
| --- | --- |
| 1. A reservation lasts 10 minutes and deletes itself | [seat-locks](../api/test/seat-locks.e2e-spec.ts): the time limit is checked on every lock, and the test skips ahead to its end |
| 2. Nobody else can reserve or buy a reserved seat | [reservations](../api/test/reservations.e2e-spec.ts): 100 people try to reserve one seat and one succeeds; 50 others try to buy a reserved seat while its owner pays, and only the owner gets it |
| 3. Paying marks the seat as sold | [bookings](../api/test/bookings.e2e-spec.ts) and reservations: a sold seat can't be booked or reserved again |
| 4. If the buyer leaves, the seat is free again | reservations: after an abandoned reservation runs out, the seat is available and the next buyer gets it |
| 5. Without Redis, no seat is sold twice | reservations: 50 people go for one seat while Redis is down from the start, stops after the seat was reserved, or stops answering. Each time, one succeeds. bookings: these tests buy without any reservation, so only PostgreSQL protects the seats. 90 people buy overlapping groups and nobody gets part of an order |

To check that the tests really guard these rules, each protection was removed on purpose. Removing the 10-minute limit, the owner check, the all-or-none script, the check at payment, `FOR UPDATE`, the ownership check before confirming or the limits on waiting for Redis each made at least one test fail.

One gap is known: just removing `ORDER BY id` doesn't fail a test, because PostgreSQL usually happens to read the seats in the same order anyway. It doesn't promise to, so the `ORDER BY` has to stay. Locking in a random order does fail.

## Known limits

- **Reserving many seats:** there are no accounts, so one person could block many seats by making many reservations. A real system would limit reservations per account.
- **Reservation ids are secret:** anyone who knows a reservation's id can use or cancel it. The API never shows them to other buyers.
- **No time limit on payment:** the simulated one always answers. A real provider may not, and would need a limit and a check afterwards whether the money was taken.
- **One Redis:** if it restarts, current reservations are lost. Buyers can still pay, but someone else may be faster.
