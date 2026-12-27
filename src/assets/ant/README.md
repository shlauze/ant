# ANT Icon System
36 UI symbols + 6 decorative metallic badges.
- UI SVG: 24 × 24 grid, stroke 1.7 px; currentColor, white, lime, ink.
- UI PNG: transparent 24/48/96 px (white/lime/ink).
- Metal SVG: transparent 192 px, vector gradients; metal PNG: 96/192/384 px.
- Use white on dark surfaces, lime for active navigation, ink on lime buttons.
- Metal is for large decorative badges only, not navigation.
- Inline a currentColor SVG to inherit CSS color. External img SVG does not inherit host text color; choose an explicit color file.
- Sprite: inline ant-icons.sprite.svg and use <svg width="24" height="24"><use href="#ant-home"/></svg>.
- See manifest.json for stable icon names.
- KZT uses the tenge symbol; verification, review and completed have distinct semantics.
