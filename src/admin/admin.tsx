import { FlavorsPage } from "./flavors-page";
import { SquareItems } from "./square-items";
import { SquareMenu, SquarePart } from "./square-menu";
import { SquarePage } from "./square-page";
import { TubCounts } from "./tub-counts";

// The dashboard's "Upload Media" button. EmDash can only turn it off together with the Media library.
if (typeof document !== "undefined") {
  const style = document.createElement("style");
  style.textContent = 'h1 + div > a[href="/_emdash/admin/media"] { display: none; }';
  document.head.appendChild(style);
}

// Sidebar pages, and the pickers for fields that hold something from Square (declared in plugin.ts).
export const pages = { "/flavors": FlavorsPage, "/tubs": TubCounts, "/square": SquarePage };

export const fields = {
  "square-items": SquareItems,
  "square-menu": SquareMenu,
  "square-part": SquarePart,
};
