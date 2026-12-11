import bwipjs from "bwip-js/node";
import { canEncode } from "@/lib/barcodes";

/**
 * A Code 128 barcode drawn on the server as SVG (sharp when printed). The text is printed under it
 * so a person can type it if the label won't scan. Text Code 128 can't carry is shown as text only.
 */
export function Barcode({ text, height = 10, className = "", label }: { text: string; height?: number; className?: string; label?: string }) {
  let svg: string | null = null;
  if (canEncode(text)) {
    try {
      svg = bwipjs.toSVG({ bcid: "code128", text, height, includetext: false, paddingwidth: 0, paddingheight: 0 });
    } catch {
      svg = null;
    }
  }
  return (
    <span className={`inline-block text-center align-top ${className}`} data-testid="barcode" data-barcode={text}>
      {svg && (
        <span
          role="img"
          aria-label={`Barcode ${label ?? text}`}
          className="block [&>svg]:h-full [&>svg]:w-auto [&>svg]:max-w-full"
          style={{ height: `${height * 1.1}mm` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      )}
      <span className="block font-mono text-[10px] leading-tight">{text}</span>
    </span>
  );
}
