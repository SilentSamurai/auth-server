/** Downloads the rows as a CSV file */
export function exportToCsv(
    headers: string[],
    rows: string[][],
    filename: string,
): void {
    const csvContent = [headers, ...rows]
        .map(cells => cells.map(toCsvCell).join(','))
        .join('\n');

    const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8;'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
}

/**
 * A spreadsheet runs a cell that starts with one of these characters as a formula, and
 * the text comes from users: an apostrophe in front makes it plain text.
 */
function toCsvCell(text: string): string {
    const isFormula = /^[=+\-@\t\r]/.test(text) && text !== '-';
    return `"${(isFormula ? "'" + text : text).replace(/"/g, '""')}"`;
}
