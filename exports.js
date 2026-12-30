"use strict";

(function (window) {
  function createExportModule(dependencies) {
    const {
      getState,
      getCurrentYear,
      yearBounds,
      withinYear,
      isFutureWork,
      currencySymbol,
      getDesktopStorageInfo,
      isBrowserTest,
      showToast,
      esc
    } = dependencies;
    const createSheet = dependencies.odsSheet || odsSheet;
    const createZip = dependencies.zipStored || zipStored;

    function xmlEscape(value) {
      return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
    }

    function odsCell(value) {
      const item = Array.isArray(value) ? value : [value, "String"];
      const raw = item[0] ?? "";
      const type = item[1] || "String";
      if (type === "Number") {
        const number = Number(raw);
        return Number.isFinite(number) ? `<table:table-cell${item[2] === "Currency" ? ' table:style-name="ce1"' : ""} office:value-type="float" office:value="${number}"/>` : "<table:table-cell/>";
      }
      if (type === "Date" && raw) {
        const ukDate = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw.slice(8, 10)}/${raw.slice(5, 7)}/${raw.slice(0, 4)}` : raw;
        return `<table:table-cell table:style-name="ce2" office:value-type="date" office:date-value="${xmlEscape(raw)}"><text:p>${xmlEscape(ukDate)}</text:p></table:table-cell>`;
      }
      return raw === "" ? "<table:table-cell/>" : `<table:table-cell${item[2] === "Header" ? ' table:style-name="ceHeader"' : ""} office:value-type="string"><text:p>${xmlEscape(raw)}</text:p></table:table-cell>`;
    }

    function odsSheet(name, rows) {
      return `<table:table table:name="${xmlEscape(name)}">${rows.map((row, rowIndex) => `<table:table-row>${row.map(value => rowIndex === 0 ? odsCell([value, "String", "Header"]) : odsCell(value)).join("")}</table:table-row>`).join("")}</table:table>`;
    }

    function crc32(bytes) {
      let crc = 0xffffffff;
      for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) {
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
      }
      return (crc ^ 0xffffffff) >>> 0;
    }

    function zipStored(files) {
      const encoder = new TextEncoder();
      const entries = [];
      const chunks = [];
      let offset = 0;
      for (const file of files) {
        const name = encoder.encode(file.name);
        const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
        const crc = crc32(data);
        const local = new Uint8Array(30 + name.length);
        const localView = new DataView(local.buffer);
        localView.setUint32(0, 0x04034b50, true);
        localView.setUint16(4, 20, true);
        localView.setUint16(6, 0x0800, true);
        localView.setUint16(8, 0, true);
        localView.setUint32(14, crc, true);
        localView.setUint32(18, data.length, true);
        localView.setUint32(22, data.length, true);
        localView.setUint16(26, name.length, true);
        local.set(name, 30);
        chunks.push(local, data);
        entries.push({ name, crc, size: data.length, offset });
        offset += local.length + data.length;
      }
      const centralStart = offset;
      for (const entry of entries) {
        const central = new Uint8Array(46 + entry.name.length);
        const view = new DataView(central.buffer);
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, 0x0800, true);
        view.setUint16(10, 0, true);
        view.setUint32(16, entry.crc, true);
        view.setUint32(20, entry.size, true);
        view.setUint32(24, entry.size, true);
        view.setUint16(28, entry.name.length, true);
        view.setUint32(42, entry.offset, true);
        central.set(entry.name, 46);
        chunks.push(central);
        offset += central.length;
      }
      const centralSize = offset - centralStart;
      const end = new Uint8Array(22);
      const endView = new DataView(end.buffer);
      endView.setUint32(0, 0x06054b50, true);
      endView.setUint16(8, entries.length, true);
      endView.setUint16(10, entries.length, true);
      endView.setUint32(12, centralSize, true);
      endView.setUint32(16, centralStart, true);
      chunks.push(end);
      return new Blob(chunks, { type: "application/vnd.oasis.opendocument.spreadsheet" });
    }

    function exportWorkbook() {
      const state = getState();
      const currentYear = getCurrentYear();
      const desktopStorageInfo = getDesktopStorageInfo();
      const [accountingPeriodStart, accountingPeriodEnd] = yearBounds();
      const settingsRows = [
        ["Setting", "Value"],
        ...Object.entries(state.settings).map(([key, value]) => [key, value && typeof value === "object" ? JSON.stringify(value) : value ?? ""]),
        ["Current accounting year", currentYear],
        ["Accounting period start", [accountingPeriodStart, "Date"]],
        ["Accounting period end", [accountingPeriodEnd, "Date"]],
        ["Backup storage", desktopStorageInfo?.dataDirectory || (isBrowserTest ? "This browser only" : "Documents\\Locum")],
        ["Automatic recovery copies", desktopStorageInfo?.backupCount ?? 0],
        ["Latest recovery copy", desktopStorageInfo?.latestBackup || ""]
      ];
      const amountLabel = `Amount (${currencySymbol()})`;
      const incomeRows = [["Date worked","Client / location","Workplace address","Return mileage (miles)","Invoice number",amountLabel,"Date sent","Date paid","Status","Notes"]];
      state.income.slice().sort((a,b) => a.date.localeCompare(b.date)).forEach(item => incomeRows.push([
        [item.date, "Date"], item.client || "", item.workplaceAddress || "", [item.mileage || 0, "Number"], item.invoice || "", [item.amount, "Number", "Currency"], [item.sent, "Date"], [item.paid, "Date"], item.paid ? "Paid" : "Unpaid", item.notes || ""
      ]));
      const clientSummary = new Map();
      for (const item of state.income.filter(item => withinYear(item.date) && !isFutureWork(item))) {
        const name = String(item.client || "").split(",")[0].trim() || "Client not entered";
        const key = name.toLocaleLowerCase("en-GB");
        const summary = clientSummary.get(key) || { name, days: 0, mileage: 0 };
        summary.days++;
        summary.mileage += Number(item.mileage) || 0;
        clientSummary.set(key, summary);
      }
      const clientRows = [["Client","Work days","Return mileage (miles)"],
        ...[...clientSummary.values()]
          .sort((a,b) => b.days - a.days || a.name.localeCompare(b.name, "en-GB"))
          .map(client => [client.name, [client.days, "Number"], [client.mileage, "Number"]])
      ];
      const expenseRows = [["Date","Description","Category",amountLabel,"Tax treatment","Notes"]];
      state.expenses.slice().sort((a,b) => a.date.localeCompare(b.date)).forEach(item => expenseRows.push([[item.date,"Date"],item.description || "",item.category || "",[item.amount,"Number","Currency"],item.taxTreatment || "Needs review",item.notes || ""]));
      const dividendRows = [["Date",amountLabel,"Notes"]];
      state.dividends.slice().sort((a,b) => a.date.localeCompare(b.date)).forEach(item => dividendRows.push([[item.date,"Date"],[item.amount,"Number","Currency"],item.notes || ""]));
      const salaryRows = [["Date paid",amountLabel,"Notes"]];
      state.salary.slice().sort((a,b) => a.date.localeCompare(b.date)).forEach(item => salaryRows.push([[item.date,"Date"],[item.amount,"Number","Currency"],item.notes || ""]));
      const pensionRows = [["Date",amountLabel,"Notes"]];
      state.pension.slice().sort((a,b) => a.date.localeCompare(b.date)).forEach(item => pensionRows.push([[item.date,"Date"],[item.amount,"Number","Currency"],item.notes || ""]));
      const currencyDecimals = new Intl.NumberFormat("en-GB", { style: "currency", currency: state.settings.currency }).resolvedOptions().maximumFractionDigits;
      const content = `<?xml version="1.0" encoding="UTF-8"?>
          <office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.3">
          <office:automatic-styles>
            <number:currency-style style:name="N107"><number:currency-symbol>${esc(currencySymbol())}</number:currency-symbol><number:number number:decimal-places="${currencyDecimals}" number:min-decimal-places="${currencyDecimals}" number:grouping="true"/></number:currency-style>
            <number:date-style style:name="NDate"><number:day number:style="long"/>/<number:month number:style="long"/>/<number:year number:style="long"/></number:date-style>
            <style:style style:name="ce1" style:family="table-cell" style:data-style-name="N107"/>
            <style:style style:name="ce2" style:family="table-cell" style:data-style-name="NDate"/>
            <style:style style:name="ceHeader" style:family="table-cell"><style:text-properties fo:font-weight="bold"/></style:style>
          </office:automatic-styles>
          <office:body><office:spreadsheet>${createSheet("Income & invoices",incomeRows)}${createSheet("Client summary",clientRows)}${createSheet("Expenses",expenseRows)}${createSheet("Salary",salaryRows)}${createSheet("Dividends",dividendRows)}${createSheet("Pension",pensionRows)}${createSheet("Settings & backups",settingsRows)}</office:spreadsheet></office:body>
          </office:document-content>`;
      const manifest = `<?xml version="1.0" encoding="UTF-8"?>
          <manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">
            <manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>
            <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
          </manifest:manifest>`;
      const spreadsheet = createZip([
        { name: "mimetype", data: "application/vnd.oasis.opendocument.spreadsheet" },
        { name: "content.xml", data: content },
        { name: "META-INF/manifest.xml", data: manifest }
      ]);
      const url = URL.createObjectURL(spreadsheet);
      const link = document.createElement("a");
      link.href = url;
      link.download = `locum-${new Date().toISOString().slice(0,10)}.ods`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("OpenDocument spreadsheet (.ods) exported.");
    }

    function exportJsonBackupFile() {
      const state = getState();
      const desktopStorageInfo = getDesktopStorageInfo();
      const backup = new Blob([JSON.stringify({
        app: "Locum",
        exportedAt: new Date().toISOString(),
        data: state,
        backups: {
          dataDirectory: desktopStorageInfo?.dataDirectory || null,
          count: desktopStorageInfo?.backupCount ?? 0,
          latest: desktopStorageInfo?.latestBackup || null
        }
      }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(backup);
      const link = document.createElement("a");
      link.href = url;
      link.download = `locum-testing-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Browser testing JSON backup exported.");
    }

    return { exportWorkbook, exportJsonBackupFile };
  }

  window.LocumExports = Object.freeze({ createExportModule });
})(window);
