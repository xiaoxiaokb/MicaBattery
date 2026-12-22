import type { DeviceKind } from "./types";

export function getDeviceIcon(kind: DeviceKind | "airpods_group"): string {
  switch (kind) {
    case "iphone":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="6.5" y="2.5" width="11" height="19" rx="2.6"/>
        <line x1="10.2" y1="5.2" x2="13.8" y2="5.2" stroke-width="1.6"/>
        <line x1="10.5" y1="18.8" x2="13.5" y2="18.8" stroke-width="1.4" opacity="0.6"/>
      </svg>`;
    case "ipad":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3.5" y="4" width="17" height="16" rx="2.4"/>
        <line x1="9.5" y1="17.6" x2="14.5" y2="17.6" stroke-width="1.4" opacity="0.6"/>
      </svg>`;
    case "watch":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 5.5L9.7 2.8C9.9 2.3 10.3 2 10.8 2h2.4c.5 0 .9.3 1.1.8l.7 2.7"/>
        <path d="M9 18.5l.7 2.7c.2.5.6.8 1.1.8h2.4c.5 0 .9-.3 1.1-.8l.7-2.7"/>
        <rect x="6.2" y="5.5" width="11.6" height="13" rx="3.2"/>
        <line x1="18.8" y1="9.2" x2="18.8" y2="11.8" stroke-width="2"/>
      </svg>`;
    case "airpods_group":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6.2 7.2a3.2 3.2 0 1 1 4.1 3.1v7.2a1.1 1.1 0 0 1-2.2 0v-6H6.8a2.8 2.8 0 0 1-.6-4.3z"/>
        <path d="M17.8 7.2a3.2 3.2 0 1 0-4.1 3.1v7.2a1.1 1.1 0 0 0 2.2 0v-6h1.3a2.8 2.8 0 0 0 .6-4.3z"/>
      </svg>`;
    case "airpods_left":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9.5 6.5a4 4 0 1 1 5 3.85V19a1.4 1.4 0 0 1-2.8 0v-7.5H10a3.5 3.5 0 0 1-.5-5z"/>
        <circle cx="10.2" cy="8.4" r="0.9" fill="currentColor" stroke="none"/>
        <text x="5.2" y="19.5" font-size="6.5" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui">L</text>
      </svg>`;
    case "airpods_right":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M14.5 6.5a4 4 0 1 0-5 3.85V19a1.4 1.4 0 0 0 2.8 0v-7.5H14a3.5 3.5 0 0 0 .5-5z"/>
        <circle cx="13.8" cy="8.4" r="0.9" fill="currentColor" stroke="none"/>
        <text x="15.4" y="19.5" font-size="6.5" font-weight="700" fill="currentColor" stroke="none" font-family="system-ui">R</text>
      </svg>`;
    case "airpods_case":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="4" y="5" width="16" height="14" rx="4.2"/>
        <line x1="4.5" y1="10.2" x2="19.5" y2="10.2" opacity="0.75"/>
        <circle cx="12" cy="13.8" r="1" fill="currentColor" stroke="none"/>
      </svg>`;
    case "airpods_max":
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 13v-1a7 7 0 0 1 14 0v1"/>
        <rect x="3.5" y="12.2" width="4" height="7" rx="2"/>
        <rect x="16.5" y="12.2" width="4" height="7" rx="2"/>
      </svg>`;
  }
}

export const BOLT_ICON = `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M9.4 1.2L3.5 8.8h4.1l-1 6 5.9-7.6H8.4l1-6z"/></svg>`;

export const WIFI_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.2 6.2a8.2 8.2 0 0 1 11.6 0"/><path d="M4.6 8.8a4.9 4.9 0 0 1 6.8 0"/><circle cx="8" cy="12" r="1" fill="currentColor" stroke="none"/></svg>`;

export const USB_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 13V3"/><path d="M6.2 4.8L8 3l1.8 1.8"/><circle cx="8" cy="13" r="1.2" fill="currentColor" stroke="none"/><path d="M8 9.8l-2.6-1.6V6.7"/><path d="M8 8.6l2.6-1.5V5.7"/></svg>`;

export const BLE_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.8 4.8l6.4 6.4L8 14V2l3.2 2.8-6.4 6.4"/></svg>`;

export const UI_ICONS = {
  rings: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="5" cy="5" r="2.5"/><circle cx="11" cy="5" r="2.5"/><circle cx="5" cy="11" r="2.5"/><circle cx="11" cy="11" r="2.5"/></svg>`,
  list: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="3" y1="4.5" x2="13" y2="4.5"/><line x1="3" y1="8" x2="13" y2="8"/><line x1="3" y1="11.5" x2="13" y2="11.5"/></svg>`,
  sun: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="2.8"/><path d="M8 2v1.4M8 12.6V14M2 8h1.4M12.6 8H14M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1"/></svg>`,
  moon: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12.8 9.8A5.2 5.2 0 0 1 6.2 3.2a5.2 5.2 0 1 0 6.6 6.6z"/></svg>`,
  pin: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 2.4l3.8 3.8-1.4 1.4-1-.4-2.5 2.5.4 2.2-1.2 1.2-2.4-2.4-2.6 2.6-.7-.7 2.6-2.6-2.4-2.4 1.2-1.2 2.2.4 2.5-2.5-.4-1 1.4-1.4z"/></svg>`,
  lock: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7.2" width="9" height="6.6" rx="1.8"/><path d="M5.5 7.2V5.3a2.5 2.5 0 0 1 5 0v1.9"/></svg>`,
  unlock: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7.2" width="9" height="6.6" rx="1.8"/><path d="M5.5 7.2V5.3a2.5 2.5 0 0 1 4.7-1.1"/></svg>`,
  refresh: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 8a5.2 5.2 0 1 1-1.4-3.6"/><path d="M13.4 2.8v2.7h-2.7"/></svg>`,
  sparkle: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2l1.4 4.1L13.5 7.5 9.4 8.9 8 13l-1.4-4.1L2.5 7.5l4.1-1.4L8 2z"/></svg>`,
  hide: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="4" y1="8.5" x2="12" y2="8.5"/></svg>`,
  close: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="4.5" y1="4.5" x2="11.5" y2="11.5"/><line x1="11.5" y1="4.5" x2="4.5" y2="11.5"/></svg>`,
  trash: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6 4.5V3.2h4v1.3M4.5 4.5l.6 8.3h5.8l.6-8.3"/></svg>`,
  settings: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"><line x1="2.5" y1="4.5" x2="13.5" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.5" fill="currentColor"/><line x1="2.5" y1="8" x2="13.5" y2="8"/><circle cx="10.5" cy="8" r="1.5" fill="currentColor"/><line x1="2.5" y1="11.5" x2="13.5" y2="11.5"/><circle cx="6.5" cy="11.5" r="1.5" fill="currentColor"/></svg>`,
  bell: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 6.8a3.8 3.8 0 0 1 7.6 0c0 2.5.9 3.4 1.3 4H2.9c.4-.6 1.3-1.5 1.3-4z"/><path d="M6.6 12.6a1.5 1.5 0 0 0 2.8 0"/></svg>`,
};
