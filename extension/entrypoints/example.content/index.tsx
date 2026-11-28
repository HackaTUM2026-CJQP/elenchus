import { createRoot } from "react-dom/client";

import { Button } from "@/components/ui/button";

export default defineContentScript({
  matches: ["*://*.example.com/*"],
  cssInjectionMode: "ui",

  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: "react-antd-tailwindcss",
      position: "inline",
      anchor: "body",

      onMount: (container, shadow) => {
        const root = createRoot(container);

        root.render(
          <>
            <Button>Button</Button>
          </>,
        );

        return root;
      },
    });

    ui.autoMount();
  },
});
