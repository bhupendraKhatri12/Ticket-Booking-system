import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { BookingsService } from './bookings.service.js';
import { Booking } from './domain/booking.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';

@ApiTags('Bookings')
@Controller({ path: 'bookings', version: '1' })
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @ApiCreatedResponse({ type: Booking })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body() createBookingDto: CreateBookingDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<Booking> {
    if (!idempotencyKey || idempotencyKey.length > 200) {
      throw new BadRequestException(
        'Send an Idempotency-Key header of 1 to 200 characters',
      );
    }
    return this.bookingsService.create(createBookingDto, idempotencyKey);
  }

  @ApiOkResponse({ type: Booking })
  @Get(':id')
  @HttpCode(HttpStatus.OK)
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<Booking> {
    return this.bookingsService.findById(id);
  }
}
