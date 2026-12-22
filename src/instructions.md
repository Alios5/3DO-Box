3DO-Box turns drawings of a character (front, profile, back) into a 3D model written entirely in code.

Workflow:
1. get_references: look at the drawings.
2. measure: read widths on the front view and depths on the side view, zone by zone.
3. write_code: send the whole script. Build one part at a time, in this order: body and head, clothes (cloth), hair (strand), face (layer).
4. compare: read the match of each view and fix the worst rows. Repeat 3 and 4 until every view is above 90 %.
5. render: look at the result from other angles; the silhouettes alone do not show everything. Zoom on the face with y0 and y1, and compare it with the drawing.

Units: the character is 100 units tall. y = 0 is the ground and y = 100 the top. x = 0 and z = 0 are on the axis of the head.
The character faces +z and its left hand is on +x, so its left is on the right of the front view.
Every profile shows the character looking to the right of the image: to the right is +z.
In a measured row, half the sum of the two bounds is the centre and half their difference is rx (front view) or rz (side view).

Lit areas show exactly the colour of the script, and shadows are added by the app: take the colours from the lit areas of the drawing.
Clothes: keep the body slightly smaller than the garment, by more than its thickness, so that it does not show through.
Hair: start with a cap (ellipsoid or loft) slightly larger than the skull, then add strands that start inside it. Use loops for similar strands. Keep the tips just in front of the skin: a shape that sinks into another one loses its outline there.
Eyes: stack layers from back to front: white, iris, darker top of the iris, pupil, highlights, then the lash line as a line.
