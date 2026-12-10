import { Hono } from "hono";
import type { ServerBindings } from "./auth";
import { apiError } from "./error";
import { health } from "./routes/health";
import { profile } from "./routes/profile";
import { workouts } from "./routes/workouts";

export { ShowUpState } from "./showup-state";

const app = new Hono<{ Bindings: ServerBindings }>()
  .route("/", health).route("/", profile).route("/", workouts);

app.notFound((c) => c.json(apiError("NOT_FOUND", "Route not found"), 404));
app.onError((_error, c) => c.json(apiError("INTERNAL_ERROR", "Request could not be completed"), 500));

export default app satisfies ExportedHandler<ServerBindings>;
