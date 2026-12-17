import { h, onMounted, type Component } from "vue";
import { MEMBER_STATUS_META, type MemberStatus } from "./mockData";

export type VueShowcaseCategory =
  | "vue-core"
  | "vue-edit"
  | "vue-slots"
  | "vue-data"
  | "vue-interaction"
  | "vue-theme";

export interface VueDemoMetrics {
  rows: number;
  cols: number;
  initMs: number;
}

export interface VueShowcaseDemoMeta {
  id: string;
  category: VueShowcaseCategory;
  title: string;
  badge: string;
  description: string;
  tips: string[];
  code: string;
  component: Component;
}

const TONE_STYLE_MAP: Record<string, { bg: string; color: string }> = {
  green: { bg: "#ecfdf5", color: "#047857" },
  blue: { bg: "#eff6ff", color: "#1d4ed8" },
  purple: { bg: "#f5f3ff", color: "#6d28d9" },
  amber: { bg: "#fff7ed", color: "#c2410c" },
  red: { bg: "#fef2f2", color: "#b91c1c" },
};

export function vBtn(
  label: string,
  onClick: () => void,
  opts?: { id?: string; primary?: boolean; active?: boolean },
) {
  return h(
    "button",
    {
      id: opts?.id,
      type: "button",
      class: `gal-btn${opts?.primary ? " is-primary" : ""}${opts?.active ? " is-active" : ""}`,
      onClick,
    },
    label,
  );
}

export function vStatusPill(status: MemberStatus) {
  const meta = MEMBER_STATUS_META[status] ?? MEMBER_STATUS_META.ACTIVE;
  const tone = TONE_STYLE_MAP[meta.tone] ?? TONE_STYLE_MAP.green!;
  return h(
    "span",
    {
      class: "vue-badge",
      style: { background: tone.bg, color: tone.color },
    },
    meta.label,
  );
}

export function useMountedMetrics(
  emit: (e: "metrics", val: VueDemoMetrics) => void,
  rows: () => number,
  cols: () => number,
  t0: number,
) {
  onMounted(() => {
    emit("metrics", {
      rows: rows(),
      cols: cols(),
      initMs: Math.round((performance.now() - t0) * 10) / 10,
    });
  });
}
