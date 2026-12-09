/** Class strings the phone editor's toolbars share. */

/** A finger-sized toggle in a toolbar or popover; lit when on. */
export const toggleClass = (on: boolean) =>
  `h-10 min-w-10 px-2 shrink-0 rounded-lg text-[13px] font-semibold disabled:opacity-40 ${
    on ? 'bg-indigo-600 text-white' : 'text-slate-200 active:bg-slate-700'
  }`;
