export type AppConfig = {
  nodeEnv: string;
  port: number;
  apiPrefix: string;
  corsOrigins: string[];
  maxConcurrentReads: number;
  maxConcurrentWrites: number;
  maxLiveConnections: number;
};
