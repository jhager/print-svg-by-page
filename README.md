# SVG Map Printer

A web-based application for printing SVG maps by room or region with customizable page layouts.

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
   - Click the file input to select your SVG or image (`.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`)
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

## Tips

- Use high-resolution SVG maps for best print quality
- Calibrate your map first for accurate scaling
- Check fit warnings before exporting to ensure selections fit on pages
