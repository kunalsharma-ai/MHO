/*
 * MyHealthOpinions consent certificate as a PDF (#84).
 *
 * The three consent pages (/consent/{healthcare,caregiver,patient}/, and their embeds) build the certificate as an
 * HTML document. "Download certificate" now calls window.MHOCertPdf(html, fileName): the certificate is laid out in a
 * hidden frame, drawn with html2canvas (so every language and script prints exactly as on screen) and saved as an A4
 * PDF with jsPDF. Pages break on blank lines, never through a line of text. Both libraries are kept next to this file
 * (vendor/) and load only when a member downloads a certificate. If anything fails the page falls back to the HTML file.
 */
(function () {
  var BASE = '/consent/vendor/';
  var loading = {};
  function load(src) {
    if (!loading[src]) {
      loading[src] = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = BASE + src;
        s.async = true;
        s.onload = resolve;
        s.onerror = function () { delete loading[src]; reject(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    return loading[src];
  }

  // a row of the canvas that is (nearly) all white: a safe place to start a new page
  function blankRow(ctx, width, y) {
    var row = ctx.getImageData(0, y, width, 1).data;
    for (var i = 0; i < row.length; i += 4) if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) return false;
    return true;
  }

  function render(html) {
    return new Promise(function (resolve, reject) {
      var frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;height:1200px;border:0;visibility:hidden';
      frame.onload = function () {
        var doc = frame.contentDocument;
        var done = function () {
          doc.documentElement.style.background = '#fff';
          doc.body.style.background = '#fff';
          doc.body.style.margin = '0 auto';
          doc.body.style.padding = '28px 32px';
          frame.style.height = doc.documentElement.scrollHeight + 'px';
          window.html2canvas(doc.body, { scale: 1.3, backgroundColor: '#ffffff', logging: false, windowWidth: 820 })
            .then(function (canvas) { frame.remove(); resolve(canvas); }, function (e) { frame.remove(); reject(e); });
        };
        (doc.fonts && doc.fonts.ready ? doc.fonts.ready : Promise.resolve()).then(done, done);
      };
      frame.srcdoc = html;
      document.body.appendChild(frame);
    });
  }

  window.MHOCertPdf = function (html, fileName) {
    return Promise.all([load('jspdf-2.5.1.umd.min.js'), load('html2canvas-1.4.1.min.js')])
      .then(function () { return render(html); })
      .then(function (canvas) {
        var jsPDF = window.jspdf.jsPDF;
        var pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
        var margin = 34;
        var pageW = pdf.internal.pageSize.getWidth() - margin * 2;
        var pageH = pdf.internal.pageSize.getHeight() - margin * 2;
        var scale = pageW / canvas.width; // canvas px → pt
        var perPage = Math.floor(pageH / scale);
        var ctx = canvas.getContext('2d');
        var y = 0;
        var first = true;
        while (y < canvas.height) {
          var h = Math.min(perPage, canvas.height - y);
          if (y + h < canvas.height) {
            // move the cut up to the nearest blank row, so no line of text is split between pages
            for (var cut = y + h; cut > y + h * 0.6; cut--) if (blankRow(ctx, canvas.width, cut)) { h = cut - y; break; }
          }
          var part = document.createElement('canvas');
          part.width = canvas.width;
          part.height = h;
          var pctx = part.getContext('2d');
          pctx.fillStyle = '#fff';
          pctx.fillRect(0, 0, part.width, part.height);
          pctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
          if (!first) pdf.addPage();
          pdf.addImage(part.toDataURL('image/jpeg', 0.72), 'JPEG', margin, margin, pageW, h * scale);
          first = false;
          y += h;
        }
        var title = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
        if (title) pdf.setProperties({ title: title.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), author: 'MyHealthOpinions' });
        pdf.save(fileName);
      });
  };
})();
