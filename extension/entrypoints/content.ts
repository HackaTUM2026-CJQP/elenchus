export default defineContentScript({
  matches: ["*://live.rbg.tum.de/*", "*://tum.live/*"],
  main() {
    console.log("Hello content.");
  },
});
