// Draws a QR code as a crisp dark-on-light picture.
import qrcode from "./vendor/qrcode.mjs";

export function qrPicture(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount(), quiet = 4;
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size + quiet * 2} ${size + quiet * 2}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code to join this room");
  svg.setAttribute("shape-rendering", "crispEdges");
  const shape = document.createElementNS(ns, "path");
  shape.setAttribute("d", path);
  shape.setAttribute("fill", "currentColor");
  svg.append(shape);
  return svg;
}
