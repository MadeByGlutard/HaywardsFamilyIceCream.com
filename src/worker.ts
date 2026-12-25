import { EmDashWorker, PluginBridge } from "@emdash-cms/cloudflare/worker";
import { exports } from "cloudflare:workers";
import { runRefresh } from "./square/connection.ts";
import { purgePages } from "./square/snapshot.ts";

export { PluginBridge };

/** The cron runs every minute for EmDash; Square is checked once an hour, in case a webhook was missed. */
const SQUARE_MINUTE = 17;

export default class Site extends EmDashWorker {
  override scheduled(controller: ScheduledController) {
    if (new Date(controller.scheduledTime).getUTCMinutes() === SQUARE_MINUTE)
      this.ctx.waitUntil(runRefresh(() => self().purgeSquare()));

    return super.scheduled(controller);
  }

  /** Not on the web: only this Worker can call it, on itself. */
  async purgeSquare() {
    await purgePages();
  }
}

/** A cron run can't clear the pages visitors get, as Cloudflare keeps those for calls to the Worker. So it calls it. */
const self = () => (exports as unknown as { default: Site }).default;
