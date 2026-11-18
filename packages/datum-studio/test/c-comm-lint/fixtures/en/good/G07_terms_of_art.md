<!-- expect: | mode=doc lang=EN -->
# Network and site design

The core network uses a spine-leaf design, and the switch fabric carries all camera traffic on its own virtual network. Each operator signs in with a hardware token, and the firewall blocks every inbound session that the operations team has not approved.

The link to the coastal site runs on leased dark fibre with a bandwidth of 10 Gbps. PT Cahaya Mandala Perkasa (Rekadaya) sized it so that the radar feed never becomes the bottleneck, even when all cameras stream at full resolution.

The radar tracks vessels moving at up to 40 knots, and the recorders take their time from the system clock. The software release follows a canary deployment on one recorder before it reaches the other recorders.

The client's security posture assessment of March 2026 rated remote access as the main gap. The analytics pipeline writes each result to the data lake in Indonesia, and six Canon VB-H45 cameras cover the loading dock and each traffic lane at the north gate. The site drawings are printed in landscape format on A3 sheets.
