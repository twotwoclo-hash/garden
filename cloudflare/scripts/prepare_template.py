"""One-time/offline PDF prep. Run from repo root: python cloudflare/scripts/prepare_template.py"""
from pathlib import Path
import json
import fitz

ROOT = Path(__file__).resolve().parents[2]
source = ROOT / "sert_temp.pdf"
out = ROOT / "cloudflare" / "assets" / "certificate.pdf"
meta = ROOT / "cloudflare" / "src" / "template-meta.json"
markers = {
    "sum": ("943817625039", (165, 245), 20),
    "date": ("97.83.4621", (180, 285), 20),
    "number": ("#685134972605813497265013", (20, 420), 10),
}
with fitz.open(source) as doc:
    if doc.page_count != 2:
        raise ValueError("Expected the original 2-page certificate")
    # Preserve the artwork dimensions and vector content; recompress only
    # embedded photo/background pixels (high quality JPEG, no downsampling).
    for page in doc:
        for image in page.get_images(full=True):
            xref = image[0]
            if image[1] != 0 or image[5] != "DeviceRGB":
                continue
            pix = fitz.Pixmap(doc, xref)
            doc.update_stream(xref, pix.tobytes("jpeg", jpg_quality=95), compress=False)
            doc.xref_set_key(xref, "Filter", "/DCTDecode")
            doc.xref_set_key(xref, "DecodeParms", "null")
    page = doc[1]
    for marker, xy, size in markers.values():
        page.insert_text(xy, marker, fontsize=size, fontname="helv", color=(1,1,1))
        xref = page.get_contents()[-1]
        doc.update_stream(xref, doc.xref_stream(xref), compress=False)
    doc.save(out, garbage=4, deflate_images=True, deflate_fonts=True, clean=False)
raw = out.read_bytes()
fields = {}
for name, (marker, _, _) in markers.items():
    needle = marker.encode("ascii").hex().encode("ascii")
    p = raw.index(needle)
    assert raw.count(needle) == 1, name
    fields[name] = {"offset": p, "length": len(marker), "marker": marker}
meta.write_text(json.dumps({"bytes": len(raw), "fields": fields}, indent=2) + "\n")
print(f"Prepared PDF: {len(raw):,} bytes")
