import path from "path";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

import { backendHostPermission, resolveBackendUrl } from "./lib/backend-url";
import { TUM_LIVE_MATCHES } from "./lib/tum-live";

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // The function form runs after WXT has loaded extension/.env, so
  // WXT_BACKEND_URL is set here when the file defines it.
  manifest: ({ browser }) => ({
    name: "TUM Live Active Recall",
    description:
      "Quick active-recall quizzes at natural breaks in TUM Live lecture recordings.",
    permissions: ["storage"],
    // The backend for the background script; TUM Live so the popup can read
    // the active tab's URL and talk to the content script there.
    host_permissions: [
      backendHostPermission(resolveBackendUrl(process.env.WXT_BACKEND_URL)),
      ...TUM_LIVE_MATCHES,
    ],
    action: {
      default_title: "TUM Live Active Recall",
    },
    ...(browser === "firefox" && {
      browser_specific_settings: {
        gecko: {
          id: "tumlive-active-recall@reply-challenge",
          // Which lecture is open (course slug, stream ID) and, for "Explain
          // what just happened", the current video frame go to our backend,
          // and so do the recording's signed playlist URLs: a 7-hour token
          // with the student's TUM Live user ID, which the backend uses only
          // in memory to download the lecture.
          data_collection_permissions: {
            required: [
              "authenticationInfo",
              "websiteActivity",
              "websiteContent",
            ],
          },
        },
      },
    }),
  }),
  vite: () => ({
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./"),
      },
    },
  }),
});
