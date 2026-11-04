import { Buffer } from "buffer";

// The NEAR wallet libraries still reach for Node's Buffer when they serialise a transaction.
if (!globalThis.Buffer) globalThis.Buffer = Buffer;
