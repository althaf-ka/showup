import type { ApiFailure } from "@showup/shared";
import { Hono } from "hono";
import { health } from "./routes/health";

const app = new Hono().route("/", health);

app.notFound((c) =>
  c.json(
    {
      error: { code: "NOT_FOUND", message: "Route not found" },
    } satisfies ApiFailure,
    404,
  ),
);

export default app satisfies ExportedHandler;
