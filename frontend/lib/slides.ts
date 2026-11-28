/** The backend rejects slide PDFs above 25 MB. */
export const MAX_SLIDES_BYTES = 25 * 1024 * 1024;

export function isPdfFile(file: File): boolean {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}
