import { parentPort, workerData } from "node:worker_threads";
import type { ChiselBenchSubmission, ChiselBenchTask } from "../schema/types.ts";
import { ChiselEnv, type ChiselEnvConfig } from "./chisel-env.ts";

type WorkerInput = {
  readonly task: ChiselBenchTask;
  readonly submission: ChiselBenchSubmission;
  readonly config: ChiselEnvConfig & { readonly keepFinalEntries?: boolean };
};

const input = workerData as WorkerInput;
const record = ChiselEnv.evaluateSubmission(input.task, input.submission, input.config);
parentPort?.postMessage(record);
