import * as tui from "@earendil-works/pi-tui";

// pi-rust embeds its own copy of pi-tui, which can lag npm. A named import of an export it lacks
// would stop the whole extension from loading, so newer helpers are looked up at runtime.
const optional = tui as unknown as { hyperlink?: (text: string, url: string) => string };

/** An OSC 8 link when this pi-tui knows how to measure one, else the plain text. */
export function hyperlink(text: string, url: string): string {
  return optional.hyperlink ? optional.hyperlink(text, url) : text;
}

const CONTROL_RUN = /[\u0000-\u001f\u007f-\u009f]+/g;

/** Text for one terminal row: newlines, tabs, and escape characters become a space. */
export function singleLine(text: string): string {
  return text.replace(CONTROL_RUN, " ");
}
