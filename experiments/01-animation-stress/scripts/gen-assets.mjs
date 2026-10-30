// Generates the static icons the manifest references. SVG is accepted wherever PNG is
// (manifest paths omit the extension), so no raster toolchain is needed.
import { writeFileSync, mkdirSync } from "node:fs";
mkdirSync("com.liquideck.lab.anim.sdPlugin/imgs", { recursive: true });
const icon = (w, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}" viewBox="0 0 72 72"><rect width="72" height="72" rx="12" fill="#1b1f3b"/><circle cx="36" cy="36" r="18" fill="#ff6b35"/><text x="36" y="66" font-size="10" fill="#fff" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`;
writeFileSync("com.liquideck.lab.anim.sdPlugin/imgs/plugin-icon.svg", icon(72, "LAB01"));
writeFileSync("com.liquideck.lab.anim.sdPlugin/imgs/action-icon.svg", icon(72, "ANIM"));
console.log("assets written");
// Rasterize to PNG at 1x/2x: the manifest validator insists on PNG for Icon.
import { execFileSync } from "node:child_process";
import { renameSync, rmSync } from "node:fs";
for (const name of ["plugin-icon", "action-icon"]) {
  for (const [sz, suffix] of [[72, ""], [144, "@2x"]]) {
    execFileSync("qlmanage", ["-t", "-s", String(sz), "-o", "com.liquideck.lab.anim.sdPlugin/imgs", `com.liquideck.lab.anim.sdPlugin/imgs/${name}.svg`], { stdio: "ignore" });
    renameSync(`com.liquideck.lab.anim.sdPlugin/imgs/${name}.svg.png`, `com.liquideck.lab.anim.sdPlugin/imgs/${name}${suffix}.png`);
  }
  rmSync(`com.liquideck.lab.anim.sdPlugin/imgs/${name}.svg`);
}
console.log("png icons written");
