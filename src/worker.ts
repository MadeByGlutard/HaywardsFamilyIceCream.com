import handler, { createScheduledHandler, PluginBridge } from "@emdash-cms/cloudflare/worker";
import { runRefresh } from "./square/connection.ts";

export { PluginBridge };

const maintenance = createScheduledHandler();

/** The cron runs every minute for EmDash; Square is checked once an hour, in case a webhook was missed. */
const SQUARE_MINUTE = 17;

export default {
  ...handler,
  scheduled(controller, env, ctx) {
    if (new Date(controller.scheduledTime).getUTCMinutes() === SQUARE_MINUTE)
      ctx.waitUntil(runRefresh());

    return maintenance(controller, env, ctx);
  },
} satisfies ExportedHandler;
