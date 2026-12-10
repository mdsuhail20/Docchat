import PDFDocument from "pdfkit";

function render(draw: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const parts: Buffer[] = [];
    doc.on("data", (part: Buffer) => parts.push(part));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    draw(doc);
    doc.end();
  });
}

function drawRow(doc: PDFKit.PDFDocument, cells: string[], y: number): void {
  cells.forEach((cell, index) => {
    doc.text(cell, 50 + index * 120, y, { width: 110, lineBreak: false });
  });
}

/** A one-page report with a heading, a paragraph, and a small table. */
export function reportPdf(northQ2 = "1,350"): Promise<Buffer> {
  return render((doc) => {
    doc.fontSize(18).text("Quarterly Report", 50, 50);
    doc
      .fontSize(11)
      .text(
        "Revenue grew in every region this quarter. The table below shows the totals by region, and the following section explains the changes.",
        50,
        90,
        { width: 495 },
      );
    const rows = [
      ["Region", "Q1 2026", "Q2 2026", "Change"],
      ["North", "1,200", northQ2, "12.5%"],
      ["South", "980", "1,010", "3.1%"],
      ["East Asia", "2,410", "2,290", "-5.0%"],
    ];
    rows.forEach((row, index) => drawRow(doc, row, 150 + index * 18));
    doc.text("Notes: figures are in thousands of dollars.", 50, 260);
  });
}

/** A table of `rowCount` rows that runs across several pages, with the header only on the first. */
export function longTablePdf(rowCount: number): Promise<Buffer> {
  return render((doc) => {
    doc.fontSize(16).text("Price List", 50, 50);
    doc.fontSize(10);
    let y = 90;
    drawRow(doc, ["Item code", "Description", "Unit price", "Stock"], y);
    for (let i = 1; i <= rowCount; i += 1) {
      y += 16;
      if (y > 780) {
        doc.addPage();
        y = 50;
      }
      drawRow(doc, [`SKU-${1000 + i}`, `Widget model ${i}`, `${(i * 3.25).toFixed(2)}`, `${i * 7}`], y);
    }
  });
}

/** A PDF with a page but no text on it, like a scan. */
export function blankPdf(): Promise<Buffer> {
  return render((doc) => {
    doc.rect(50, 50, 200, 200).fill("#cccccc");
  });
}

/** A two-page services agreement in plain prose, with numbered clauses. */
export function contractPdf(): Promise<Buffer> {
  return render((doc) => {
    doc.fontSize(18).text("Master Services Agreement", 50, 50);
    doc.fontSize(11);
    const clauses: [string, string][] = [
      ["1. Term", "This agreement starts on 1 March 2026 and runs for an initial term of twenty-four (24) months. It then renews for successive periods of twelve (12) months unless either party gives notice under clause 9."],
      ["2. Fees", "The customer shall pay the supplier a monthly fee of USD 18,500, invoiced in advance on the first business day of each month. Invoices are payable within forty-five (45) days of the invoice date."],
      ["3. Late payment", "Overdue amounts bear interest at 1.5% per month, calculated daily from the due date until the date of payment."],
      ["4. Service levels", "The supplier shall keep the platform available 99.9% of the time in each calendar month, measured excluding scheduled maintenance announced at least five (5) business days in advance."],
      ["5. Liability", "Each party's total liability under this agreement in any contract year is limited to the fees paid in the twelve (12) months before the claim arose. Neither party is liable for indirect or consequential loss."],
      ["9. Termination", "Either party may terminate this agreement for convenience by giving ninety (90) days' written notice to the other party. Either party may terminate immediately if the other commits a material breach and fails to remedy it within thirty (30) days of being asked to."],
      ["10. Governing law", "This agreement is governed by the laws of England and Wales, and the courts of London have exclusive jurisdiction."],
    ];
    let y = 95;
    for (const [title, body] of clauses) {
      if (y > 680) {
        doc.addPage();
        y = 50;
      }
      doc.fontSize(14).text(title, 50, y);
      y += 24;
      doc.fontSize(11).text(body, 50, y, { width: 495 });
      y += doc.heightOfString(body, { width: 495 }) + 26;
    }
  });
}
