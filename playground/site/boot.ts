import "../../src/dom/styles/index.css";
import "./demoStyles.css";
import "./portal.css";
import { createApp } from "vue";
import { PortalApp, parseInitialPortalParams } from "./PortalApp";

export function mountPortal(defaults: {
  defaultPageId: string;
  defaultFramework: "vue" | "native";
}): void {
  const initial = parseInitialPortalParams(defaults);
  createApp(PortalApp, initial).mount("#app");
}
