import mongoose from "mongoose";
import { MongoClient } from "mongodb";
import { ConnectionString } from "mongodb-connection-string-url";
import { env } from "./env.js";

/**
 * One MongoClient is shared by Better Auth and Mongoose.
 * MongoClient is designed to be created once and reused for the process lifetime.
 */
const mongoConnectionString = new ConnectionString(env.MONGODB_URI);
mongoConnectionString.pathname = `/${env.MONGODB_DB}`;
export const mongoClient = new MongoClient(mongoConnectionString.toString());
export const mongoDb = mongoClient.db(env.MONGODB_DB);

/**
 * Mongoose models created on this connection write to the same database as
 * Better Auth without opening a second connection pool.
 */
export const mongooseConnection = mongoose.createConnection();

let connectionPromise: Promise<void> | null = null;

export const connectDatabase = (): Promise<void> => {
  if (!connectionPromise) {
    connectionPromise = mongoClient
      .connect()
      .then(() => {
        mongooseConnection.setClient(mongoClient);
        console.log("MongoDB client connected");
      })
      .catch((error: unknown) => {
        // Allow the next request/startup attempt to retry after a transient failure.
        connectionPromise = null;
        throw error;
      });
  }

  return connectionPromise;
};

export const isDatabaseConnected = (): boolean => mongooseConnection.readyState === 1;

export const closeDatabase = async (): Promise<void> => {
  await mongooseConnection.close();
  await mongoClient.close();
};