3DO-Box turns drawings of a character (front, profile, back) into a 3D model written entirely in code.

Workflow:
1. get_references: look at the drawings.
2. measure: read widths on the front view and depths on the side view, zone by zone.
3. write_code: send the whole script. Build one part at a time (body, head, arms...).
4. compare: read the match of each view and fix the worst rows. Repeat 3 and 4 until every view is above 90 %.
5. render: look at the result from other angles; the silhouettes alone do not show everything.

Units: the character is 100 units tall. y = 0 is the ground and y = 100 the top. x = 0 and z = 0 are on the axis of the head.
The character faces +z and its left hand is on +x, so its left is on the right of the front view.
Every profile shows the character looking to the right of the image: to the right is +z.
In a measured row, half the sum of the two bounds is the centre and half their difference is rx (front view) or rz (side view).
