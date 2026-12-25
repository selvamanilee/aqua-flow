import type { APIOptions } from 'primereact/api';

/** PrimeReact supplies behaviour (focus trap, keyboard, overlays); theme.css supplies every pixel. */
export const prime: Partial<APIOptions> = {
  unstyled: true, ripple: false, hideOverlaysOnDocumentScrolling: false,
  zIndex: { modal: 1100, overlay: 1200, menu: 1200, tooltip: 1300, toast: 1400 } as APIOptions['zIndex'],
  pt: {
    dialog: { mask: { className: 'p-overlay' }, root: { className: 'p-dialog-box' }, header: { className: 'p-head' }, headerTitle: { className: 'p-head-title' }, headerIcons: { className: 'flex' }, closeButton: { className: 'icon-btn' }, content: { className: 'p-body' }, footer: { className: 'p-foot' } },
    toast: { root: { className: 'p-toasts' }, message: { className: 'p-toast' }, content: { className: 'flex w-full gap-3 items-start' }, icon: { className: 'mt-1' }, text: { className: 'flex-1' }, summary: { className: 'font-semibold block' }, detail: { className: 'text-[.9375rem] opacity-90' }, closeButton: { className: 'icon-btn !w-7 !h-7' } },
    autocomplete: { root: { className: 'relative block' }, input: { root: { className: 'input' } }, panel: { className: 'p-list mt-1' }, list: { className: 'list-none' }, item: { className: 'p-option' }, emptyMessage: { className: 'px-3 py-2 text-ink-2' }, loadingIcon: { className: 'absolute right-3 top-3 animate-spin' } },
    menu: { root: { className: 'p-list min-w-52' }, menu: { className: 'list-none' }, content: { className: 'p-option' }, action: { className: 'flex items-center gap-2.5 no-underline' }, separator: { className: 'my-1 border-t border-line' } },
    tooltip: { root: { className: 'px-2 py-1 rounded bg-ink text-page text-sm' }, text: {}, arrow: { className: 'hidden' } },
  } as APIOptions['pt'],
};
