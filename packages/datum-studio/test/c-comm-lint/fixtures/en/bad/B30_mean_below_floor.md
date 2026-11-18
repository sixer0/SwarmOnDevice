<!-- expect: | mode=doc lang=EN -->
# Storage design

The array holds the recordings of all cameras for one year. Each recorder writes to its own volume. The volumes sit on two separate storage nodes. A failed disk does not stop the recording. The second node takes over within one minute. Operators see the change on their screen. The design keeps the evidence chain intact. Each export carries a signature from the system. The police can check the signature on any computer. The vendor supports the format in its own viewer. Rekadaya tests the export before handover. The test report goes to the client.
