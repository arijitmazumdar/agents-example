import OpenAI from "openai";

const client = new OpenAI();
const model = "gpt-6-luna";

interface SubmitOrderArgs {
  sku: string;
  order_datetime: string;
  quantity: number;
  task_handle: string;
}

interface OrderResult {
  task_handle: string;
  orderId: string;
  status: "accepted";
  sku: string;
  quantity: number;
}

interface WaitArgs {
  task_handles: string[];
}

interface OrderTask {
  // Keep the API call ID so the result can be sent back to this exact call.
  callId: string;
  handle: string;
  job: Promise<string>;
  result?: string;
}

type OrderState = "received" | "processing" | "accepted";

const tools: OpenAI.Responses.Tool[] = [
  {
    type: "function",
    name: "submitOrder",
    description:
      "Start submitting an order in the background. Choose a fresh task_handle, then continue other useful work. Use waitForTasks with that handle before reporting the order result.",
    async: true,
    strict: true,
    parameters: {
      type: "object",
      properties: {
        sku: { type: "string", description: "Product SKU to order." },
        order_datetime: {
          type: "string",
          description: "Requested order date and time in ISO 8601 format, including a timezone.",
        },
        quantity: {
          type: "integer",
          description: "Number of units to order; must be greater than zero.",
        },
        task_handle: {
          type: "string",
          description: "A fresh unique handle for this background order task.",
        },
      },
      required: ["sku", "order_datetime", "quantity", "task_handle"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "getCurrentTime",
    description: "Get the current date and time for an IANA timezone.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        timezone: {
          type: "string",
          description: "IANA timezone name, such as America/Los_Angeles or Asia/Tokyo.",
        },
      },
      required: ["timezone"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "waitForTasks",
    description:
      "Wait for one or more previously started background tasks. Pass their task_handles. The app will return each finished result on its original tool call, followed by this wait call's completion status.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        task_handles: {
          type: "array",
          items: { type: "string" },
          description: "Handles returned by earlier submitOrder calls.",
        },
      },
      required: ["task_handles"],
      additionalProperties: false,
    },
  },
];

const delay = (durationMs: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, durationMs));

// The handle is the model-facing key for observing an order's lifecycle.
const orderStates = new Map<string, OrderState>();

// This mock service deliberately pauses between states so the background lifecycle
// is visible in the terminal. Replace it with a real order service in production.
async function submitOrder(args: SubmitOrderArgs): Promise<OrderResult> {
  const orderId = `order-${Date.now()}`;
  orderStates.set(args.task_handle, "received");
  console.log(`[order ${args.task_handle}] ${orderStates.get(args.task_handle)} (${orderId})`);
  await delay(1_000);
  orderStates.set(args.task_handle, "processing");
  console.log(`[order ${args.task_handle}] ${orderStates.get(args.task_handle)}`);
  await delay(2_000);
  orderStates.set(args.task_handle, "accepted");
  console.log(`[order ${args.task_handle}] ${orderStates.get(args.task_handle)}`);
  return {
    task_handle: args.task_handle,
    orderId,
    status: "accepted",
    sku: args.sku,
    quantity: args.quantity,
  };
}

async function getCurrentTime(timezone: string) {
  const timestamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    dateStyle: "full",
    timeStyle: "long",
  }).format(new Date());
  return { timezone, timestamp };
}

function parseObject(rawArgs: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(rawArgs);
  } catch {
    throw new Error("Tool arguments were not valid JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Tool arguments must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function parseSubmitOrderArgs(rawArgs: string): SubmitOrderArgs {
  const value = parseObject(rawArgs);
  if (
    typeof value.sku !== "string" ||
    value.sku.trim() === "" ||
    typeof value.order_datetime !== "string" ||
    Number.isNaN(Date.parse(value.order_datetime)) ||
    typeof value.quantity !== "number" ||
    !Number.isInteger(value.quantity) ||
    value.quantity <= 0 ||
    typeof value.task_handle !== "string" ||
    value.task_handle.trim() === ""
  ) {
    throw new Error(
      "Expected a non-empty sku and task_handle, valid order_datetime, and positive integer quantity.",
    );
  }
  return {
    sku: value.sku,
    order_datetime: value.order_datetime,
    quantity: value.quantity,
    task_handle: value.task_handle,
  };
}

function parseWaitArgs(rawArgs: string): WaitArgs {
  const value = parseObject(rawArgs);
  if (
    !Array.isArray(value.task_handles) ||
    value.task_handles.length === 0 ||
    value.task_handles.some((handle) => typeof handle !== "string") ||
    new Set(value.task_handles).size !== value.task_handles.length
  ) {
    throw new Error("task_handles must be a non-empty array of distinct strings.");
  }
  return { task_handles: value.task_handles as string[] };
}

async function runWithTools(userPrompt: string): Promise<string> {
  const instructions =
    "You are an e-commerce order assistant. Check that SKU and quantity were provided; ask if either is missing and do not invent them. If no order date/time was provided, call getCurrentTime using the customer's timezone if known, otherwise UTC. Call submitOrder to start the order in the background with a fresh unique task_handle. While it runs, tell the customer the order is being processed and do independent useful work, such as confirming the SKU, quantity, and requested time. Then call waitForTasks with that exact handle when you need the result. Never report an order as accepted or invent an order ID before the original submitOrder result arrives.";

  let response = await client.responses.create({
    model,
    tools,
    tool_choice: "auto",
    instructions,
    input: userPrompt,
  });
  const tasksByHandle = new Map<string, OrderTask>();
  // Handles stay reserved after completion so the model cannot accidentally reuse one.
  const usedHandles = new Set<string>();
  const deliveredCallIds = new Set<string>();

  for (let iteration = 0; iteration < 10; iteration++) {
    console.log(`\n--- response ${iteration + 1} (${response.id}) ---`);
    console.log("assistant text:", response.output_text || "(none yet)");
    const calls = response.output.filter(
      (item): item is OpenAI.Responses.ResponseFunctionToolCall =>
        item.type === "function_call",
    );
    const outputs: OpenAI.Responses.ResponseInputItem.FunctionCallOutput[] = [];

    // Start async work before handling wait calls, including a wait in this response.
    for (const call of calls) {
      if (call.name !== "submitOrder") continue;
      try {
        const args = parseSubmitOrderArgs(call.arguments);
        if (usedHandles.has(args.task_handle)) {
          throw new Error(`task_handle was already used: ${args.task_handle}`);
        }
        usedHandles.add(args.task_handle);
        console.log(
          `[tool ${call.call_id}] submitOrder started asynchronously; handle=${args.task_handle}`,
        );
        const task: OrderTask = {
          callId: call.call_id,
          handle: args.task_handle,
          job: submitOrder(args).then((result) => JSON.stringify(result)),
        };
        tasksByHandle.set(args.task_handle, task);
      } catch (error) {
        outputs.push({
          type: "function_call_output",
          call_id: call.call_id,
          output: JSON.stringify({ error: error instanceof Error ? error.message : "Invalid order." }),
        });
      }
    }

    for (const call of calls) {
      if (call.name === "submitOrder") continue;

      if (call.name === "getCurrentTime") {
        try {
          const { timezone } = parseObject(call.arguments);
          if (typeof timezone !== "string") throw new Error("Expected a timezone string.");
          const result = await getCurrentTime(timezone);
          outputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify(result),
          });
        } catch (error) {
          outputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify({ error: error instanceof Error ? error.message : "Invalid timezone." }),
          });
        }
        continue;
      }

      if (call.name === "waitForTasks") {
        try {
          const { task_handles: handles } = parseWaitArgs(call.arguments);
          const tasks = handles.map((handle) => {
            const task = tasksByHandle.get(handle);
            if (!task) throw new Error(`Unknown task_handle: ${handle}`);
            return task;
          });
          console.log(`[tool ${call.call_id}] waitForTasks waiting for: ${handles.join(", ")}`);
          await Promise.all(tasks.map(async (task) => {
            if (task.result === undefined) task.result = await task.job;
          }));
          // Return each job result on its submitOrder call ID before the wait status.
          for (const task of tasks) {
            if (deliveredCallIds.has(task.callId)) continue;
            console.log(`[tool ${task.callId}] submitOrder completed; returning original call result`);
            outputs.push({ type: "function_call_output", call_id: task.callId, output: task.result! });
            deliveredCallIds.add(task.callId);
          }
          outputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify({ status: "completed", completed_task_handles: handles }),
          });
        } catch (error) {
          outputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify({ error: error instanceof Error ? error.message : "Wait failed." }),
          });
        }
        continue;
      }

      outputs.push({
        type: "function_call_output",
        call_id: call.call_id,
        output: JSON.stringify({ error: `Unknown tool: ${call.name}` }),
      });
    }

    if (calls.length === 0) {
      if (response.output_text) return response.output_text;
      throw new Error("The model returned neither tool calls nor a final answer.");
    }
    if (outputs.length === 0) {
      throw new Error("The model started an async order but did not call waitForTasks.");
    }

    console.log("sending tool outputs:", outputs.map((output) => output.call_id));
    response = await client.responses.create({
      model,
      tools,
      tool_choice: "auto",
      instructions,
      previous_response_id: response.id,
      input: outputs,
    });
  }

  throw new Error("Reached the maximum number of tool-call iterations.");
}

async function main() {
  const reply = await runWithTools(
    "Submit an order for 2 units of SKU WIDGET-42. My timezone is America/Los_Angeles. Tell me what happens while the order is processing, then give me the final order ID and status.",
  );
  console.log("\nFinal assistant answer:\n" + reply);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
