// Клиентский слой: экспорт диаграмм SVG/PNG (раздел 9.4 ТЗ).
(function () {
  "use strict";

  function download(blob, filename) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1500);
  }

  function svgFilename(svg) {
    return (svg.id || "chart") + "-" + new Date().toISOString().slice(0, 10);
  }

  function exportSvg(svg) {
    var clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.style.maxWidth = "none";
    var vb = (svg.getAttribute("viewBox") || "").split(/\s+/).map(Number);
    if (vb.length === 4 && vb[2] > 0) {
      clone.setAttribute("width", String(vb[2]));
      clone.setAttribute("height", String(vb[3]));
    }
    var text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
    download(new Blob([text], { type: "image/svg+xml;charset=utf-8" }), svgFilename(svg) + ".svg");
  }

  function exportPng(svg) {
    var vb = (svg.getAttribute("viewBox") || "").split(/\s+/).map(Number);
    var w = vb.length === 4 ? vb[2] : 800;
    var h = vb.length === 4 ? vb[3] : 600;
    var clone = svg.cloneNode(true);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    var text = new XMLSerializer().serializeToString(clone);
    var img = new Image();
    img.onload = function () {
      var scale = 2;
      var canvas = document.createElement("canvas");
      canvas.width = w * scale;
      canvas.height = h * scale;
      var ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(function (blob) {
        if (blob) download(blob, svgFilename(svg) + ".png");
      }, "image/png");
    };
    img.onerror = function () { alert("Не удалось отрисовать PNG в этом браузере."); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
  }

  function addButtons() {
    var svgs = document.querySelectorAll("svg[id]");
    svgs.forEach(function (svg) {
      if (svg.parentElement && svg.parentElement.querySelector(".export-btns")) return;
      var bar = document.createElement("div");
      bar.className = "export-btns";
      var bSvg = document.createElement("button");
      bSvg.className = "btn small";
      bSvg.textContent = "⤓ SVG";
      bSvg.type = "button";
      bSvg.addEventListener("click", function () { exportSvg(svg); });
      var bPng = document.createElement("button");
      bPng.className = "btn small";
      bPng.textContent = "⤓ PNG";
      bPng.type = "button";
      bPng.addEventListener("click", function () { exportPng(svg); });
      bar.appendChild(bSvg);
      bar.appendChild(bPng);
      svg.parentElement.insertBefore(bar, svg.nextSibling);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", addButtons);
  } else {
    addButtons();
  }
})();
