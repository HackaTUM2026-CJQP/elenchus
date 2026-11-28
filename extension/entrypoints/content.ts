export default defineContentScript({
  matches: ["*://live.rbg.tum.de/*"],
  main() {
    console.log("Hello content.");
  },
});
