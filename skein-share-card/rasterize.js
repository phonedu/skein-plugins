"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    Object.assign(module.exports, api);
    module.exports.ShareCardRaster = api;
  }
  root.ShareCardRaster = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  function inlineStyles(source, clone) {
    const sourceNodes = [source, ...source.querySelectorAll("*")];
    const cloneNodes = [clone, ...clone.querySelectorAll("*")];
    sourceNodes.forEach((node, index) => {
      const style = getComputedStyle(node);
      cloneNodes[index].setAttribute("style", Array.from(style).map((name) => `${name}:${style.getPropertyValue(name)};`).join(""));
    });
  }

  const dataUrlToBytes = (url) => {
    const binary = atob(url.split(",")[1]);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  };

  function rasterDimensions(node, scale = 2) {
    const logicalWidth = Math.ceil(node.offsetWidth);
    const logicalHeight = Math.ceil(node.offsetHeight);
    return { logicalWidth, logicalHeight, width: logicalWidth * scale, height: logicalHeight * scale };
  }

  /** The card as a standalone SVG: cloned nodes with their computed styles
   *  inlined, inside one foreignObject — the same document toPng draws. */
  function toSvg(node) {
    const dimensions = rasterDimensions(node, 1);
    const width = dimensions.logicalWidth;
    const height = dimensions.logicalHeight;
    const clone = node.cloneNode(true);
    inlineStyles(node, clone);
    clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    const serialized = new XMLSerializer().serializeToString(clone);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
  }

  async function toPng(node, scale = 2) {
    const dimensions = rasterDimensions(node, scale);
    const width = dimensions.logicalWidth;
    const height = dimensions.logicalHeight;
    const svg = toSvg(node);
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
    const canvas = document.createElement("canvas");
    canvas.width = dimensions.width; canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    context.scale(scale, scale); context.drawImage(image, 0, 0, width, height);
    return { bytes: dataUrlToBytes(canvas.toDataURL("image/png")), width: canvas.width, height: canvas.height };
  }

  return { inlineStyles, dataUrlToBytes, rasterDimensions, toSvg, toPng };
});
