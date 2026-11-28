import { registerMessageRouter } from "@/lib/background/router";
import { getInstallId } from "@/lib/identity";

export default defineBackground(() => {
  // Listeners must be registered synchronously on every start: Chrome stops
  // the service worker when idle and starts it again for the next event.
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== "install") {
      return;
    }
    void browser.tabs.create({ url: browser.runtime.getURL("/welcome.html") });
    void getInstallId();
  });

  registerMessageRouter();
});
