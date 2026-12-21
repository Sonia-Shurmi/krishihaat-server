import cors from "cors";
import express, { Request, Response } from "express";
import { toNodeHandler } from "better-auth/node";
import { closeDatabase, connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { auth } from "./lib/auth.js";
import { protectedTestRoutes } from "./routes/protected-test.routes.js";
import { cropRoutes } from "./modules/crop/crop.routes.js";
import { batchRoutes } from "./modules/batch/batch.routes.js";
import { orderRoutes } from "./modules/order/order.routes.js";
import { paymentRoutes } from "./modules/payment/payment.routes.js";
import { userRoutes } from "./modules/user/user.routes.js";
import { aiRoutes } from "./modules/ai/ai.routes.js";
import { adminAliasRoutes, operatorAliasRoutes } from "./modules/user/user.routes.js";
import { errorHandler } from "./shared/middlewares/errorHandler.js";
import { notFoundHandler } from "./shared/middlewares/validateRequest.js";

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin header are server-to-server calls.
      if (!origin || origin === env.CLIENT_ORIGIN) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

// Better Auth must receive the raw request stream, so mount it before express.json().
app.all("/api/auth/{*any}", toNodeHandler(auth));

// Stripe webhook signature verification needs the raw request body.
// Skip JSON/urlencoded parsing for webhook path; route applies express.raw().
app.use((req, res, next) => {
  if (req.originalUrl.startsWith("/api/payments/stripe/webhook")) {
    next();
    return;
  }
  express.json()(req, res, next);
});
app.use((req, res, next) => {
  if (req.originalUrl.startsWith("/api/payments/stripe/webhook")) {
    next();
    return;
  }
  express.urlencoded({ extended: false })(req, res, next);
});

app.get("/", (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: "KrishiHaat API is running!",
  });
});

// Temporary Phase 2 verification routes.
app.use("/api/test", protectedTestRoutes);

app.use("/api/crops", cropRoutes);
app.use("/api/batches", batchRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/payment", paymentRoutes); // assignment-name alias
app.use("/api/users", userRoutes);
app.use("/api/admin", adminAliasRoutes); // assignment-name aliases
app.use("/api/operator", operatorAliasRoutes); // assignment-name aliases
app.use("/api/ai", aiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

void connectDatabase().catch(() => {
  console.error("MongoDB connection failed. Check MONGODB_URI and database availability.");
});

const server = app.listen(env.PORT, () => {
  console.log(`KrishiHaat server running on port ${env.PORT}`);
});

const shutdown = (): void => {
  server.close(async () => {
    try {
      await closeDatabase();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
