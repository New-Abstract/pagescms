import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

const config = [
  ...nextCoreWebVitals,
  {
    rules: {
      "react/display-name": "off",
      "react-hooks/error-boundaries": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/preserve-manual-memoization": "off",
      // Webstudio runs on Cloudflare Workers without Next's image optimizer,
      // so plain <img> is deliberate (thumbnails, avatars, preview photos).
      "@next/next/no-img-element": "off",
    },
  },
];

export default config;
