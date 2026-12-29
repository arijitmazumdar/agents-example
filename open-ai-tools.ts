import OpenAI from "openai";

// Reads OPENAI_API_KEY from the environment automatically.
const client = new OpenAI();

type TemperatureUnit = "celsius" | "fahrenheit";

interface WeatherArgs {
  location: string;
  unit: TemperatureUnit;
}

// 1. Define the tools exposed to the model.
const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "get_weather",
      description: "Get the current weather for a given city.",
      strict: true,
      parameters: {
        type: "object",
        properties: {
          location: {
            type: "string",
            description: "City name, e.g. Tokyo or San Francisco.",
          },
          unit: {
            type: "string",
            enum: ["celsius", "fahrenheit"],
            description: "Temperature unit to return.",
          },
        },
        required: ["location", "unit"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_current_time",
      description: "Get the current local time for an IANA timezone.",
      async: true,
      strict: true,
      parameters: {
        type: "object",
        properties: {
          timezone: {
            type: "string",
            description: "IANA timezone name, e.g. Asia/Tokyo or America/Los_Angeles.",
          },
        },
        required: ["timezone"],
        additionalProperties: false,
      },
    },
  },
];

// 2. Implement the local tool functions (replace with real API calls as needed).
function getWeather({ location, unit }: WeatherArgs) {
  const tempC = location.toLowerCase().includes("tokyo") ? 18 : 22;
  const temperature =
    unit === "fahrenheit" ? Math.round((tempC * 9) / 5 + 32) : tempC;

  return {
    location,
    temperature,
    unit,
    condition: "Partly cloudy",
  };
}

async function getCurrentTime(timezone: string) {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());
    return { timezone, currentTime: formatted };
  } catch {
    return { error: `Invalid timezone: ${timezone}` };
  }
}

async function executeTool(name: string, rawArgs: string): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs);
  } catch {
    return JSON.stringify({ error: `Invalid JSON arguments for ${name}` });
  }

  switch (name) {
    case "get_weather": {
      const { location, unit } = parsed as Partial<WeatherArgs>;
      if (typeof location !== "string" || (unit !== "celsius" && unit !== "fahrenheit")) {
        return JSON.stringify({ error: "Invalid arguments for get_weather" });
      }
      return JSON.stringify(getWeather({ location, unit }));
    }
    case "get_current_time": {
      const { timezone } = parsed as { timezone?: unknown };
      if (typeof timezone !== "string") {
        return JSON.stringify({ error: "Invalid arguments for get_current_time" });
      }
      // Await async tools before serializing their results for the model.
      return JSON.stringify(await getCurrentTime(timezone));
    }
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

// 3. Run the message loop until the model returns a final text response.
async function runWithTools(userPrompt: string): Promise<string> {
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: "system",
      content: "You are a helpful assistant. Use the provided tools when needed.",
    },
    { role: "user", content: userPrompt },
  ];

  const maxIterations = 5;

  for (let i = 0; i < maxIterations; i++) {
    const response = await client.chat.completions.create({
      model: "gpt-6-luna",
      reasoning_effort: "none",
      messages,
      tools,
      tool_choice: "auto",
    });

    const assistantMessage = response.choices[0]?.message;
    if (!assistantMessage) {
      throw new Error("OpenAI returned an empty response.");
    }

    // Always append the assistant message (including any tool_calls) to history.
    messages.push(assistantMessage);

    const toolCalls = assistantMessage.tool_calls;
    if (!toolCalls || toolCalls.length === 0) {
      return assistantMessage.content ?? "";
    }

    // Execute every requested tool call and send results back with matching tool_call_id.
    for (const toolCall of toolCalls) {
      if (toolCall.type !== "function") {
        continue;
      }

      const result = await executeTool(
        toolCall.function.name,
        toolCall.function.arguments
      );

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        content: result,
      });
    }
  }

  throw new Error("Reached maximum tool-call iterations without a final response.");
}

async function main() {
  const reply = await runWithTools(
    "What is the weather in Tokyo (in celsius) and the current time there?"
  );
  console.log(reply);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

