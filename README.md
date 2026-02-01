# SVG Map Printer

A web-based application for printing SVG maps by room or region with customizable page layouts.

Try it at [SVG to Printable Page](https://jhager.github.io/print-svg-by-page/)

## Features

- **Rectangle & Polygon Selection**: Draw rectangular or polygonal selections on your map
- **Calibration Tool**: Calibrate scale by defining pixel-to-inch ratios
- **PDF Export**: Generate PDFs with customizable page sizes, orientation, and margins
- **Fit Warnings**: See how selections fit on printed pages before exporting

## How to Run

### Quick Start

1. **Open in a Browser**: Simply open `index.html` in a web browser
   - Double-click `index.html`, or
   - Right-click → "Open with" → Choose your browser
   - Or run a local static server for consistent behavior (recommended):

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

2. **Load an SVG or image file**: 
   - Click the file input to select your SVG or image (`.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`). For highest resolution results use `.svg`
   - The map will be displayed in the preview area

3. **Calibrate (Optional)**:
   - Click the "📏 Draw Calibration Line" button
   - Click and drag to draw a reference line on your map representing a known distance
   - Enter the actual distance in inches
   - This ensures accurate scale on printed pages

4. **Configure Print Settings**:
   - Choose page size (Letter, A4, Legal)
   - Select orientation (Portrait, Landscape)
   - Adjust margins as needed

5. **Make Selections**:
   - Click the "Rectangle" or "Polygon" tab
   - Draw your selections on the map
   - Use the preview panel to see how they'll print

6. **Export to PDF**:
   - Click "🖨️ Generate PDF" to download your map pages

## Requirements

- Any modern web browser (Chrome, Firefox, Safari, Edge)
- No installation or server required

## File Structure

- `index.html` - Main application interface and styling
- `app.js` - Core application logic and PDF generation
- `README.md` - This file

## Browser Compatibility

- Chrome/Chromium (recommended)
- Firefox
- Safari
- Edge

All modern browsers with Canvas and PDF support will work.

## Example: Using Watabou's Procgen Arcana

This is a typical workflow I use to generate printable dungeon maps:

1. Generate a map at [Watabou's Procgen Arcana](https://watabou.github.io/) and configure the options you like.
2. Export or save the map as an SVG file to your computer (use the site's export feature or right-click → Save as SVG).
3. Open the [SVG to Printable Page](https://jhager.github.io/print-svg-by-page/) in a browser.
4. Load your saved SVG using the file input in the app — the map will appear in the preview area.
5. (Optional) Calibrate the scale: click the "📏 Draw Calibration Line" button, draw a reference line on the map for a known distance, and enter the distance in inches. This enables the app to show selection dimensions in inches.
6. Configure print settings: choose your page size, orientation, and margins.
7. Make selections for each printable page. For better alignment when assembling printed pages, intentionally create overlapping areas along hallways so the same hallway prints on both adjacent pages — this makes it easy to match and tape pages together. A good overlap is roughly 0.5"–1.0".
8. Check the fit warnings and adjust scale, margins, or selection sizes as needed.
9. Click "🖨️ Generate PDF" to export each selection as a page in the PDF. Print the pages and align the overlapping hallways when assembling your physical map.