export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const hfToken = env.HF_API_TOKEN;
    const imageBuffer = await request.arrayBuffer();
    if (!imageBuffer || imageBuffer.byteLength === 0) {
      return new Response(JSON.stringify({ error: "Empty image" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    const baseHeaders = {};
    if (hfToken) baseHeaders["Authorization"] = `Bearer ${hfToken}`;

    // Official Hugging Face Spaces running BRIA RMBG-2.0 & BiRefNet
    const spaces = [
      {
        baseUrl: "https://briaai-bria-rmbg-2-0.hf.space",
        endpoint: "/gradio_api/call/image"
      },
      {
        baseUrl: "https://not-lain-background-removal.hf.space",
        endpoint: "/gradio_api/call/image"
      }
    ];

    let lastError = "Spaces busy";

    for (const space of spaces) {
      try {
        // 1. Upload image to Space
        const formData = new FormData();
        formData.append("files", new Blob([imageBuffer], { type: "image/png" }), "input.png");

        const uploadRes = await fetch(`${space.baseUrl}/gradio_api/upload`, {
          method: "POST",
          headers: baseHeaders,
          body: formData
        });
        if (!uploadRes.ok) {
          lastError = `Upload ${uploadRes.status}: ${await uploadRes.text()}`;
          continue;
        }
        const uploadedFiles = await uploadRes.json();
        const filePath = uploadedFiles[0];

        // 2. Trigger BRIA RMBG-2.0 / BiRefNet inference
        const callRes = await fetch(`${space.baseUrl}${space.endpoint}`, {
          method: "POST",
          headers: { ...baseHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            data: [{ path: filePath, meta: { _type: "gradio.FileData" } }]
          })
        });
        if (!callRes.ok) {
          lastError = `Call ${callRes.status}: ${await callRes.text()}`;
          continue;
        }
        const { event_id } = await callRes.json();

        // 3. Read SSE stream for final transparent PNG URL
        const streamRes = await fetch(`${space.baseUrl}${space.endpoint}/${event_id}`, {
          headers: baseHeaders
        });
        const sseText = await streamRes.text();

        const dataMatch = sseText.match(/event:\s*complete[\s\S]*?data:\s*(\[.*\])/);
        if (!dataMatch) {
          lastError = `SSE incomplete: ${sseText.slice(0, 200)}`;
          continue;
        }

        const parsedData = JSON.parse(dataMatch[1]);
        const outItem = Array.isArray(parsedData[0]) ? parsedData[0][0] : parsedData[0];
        const outUrl = outItem?.url || (outItem?.path ? `${space.baseUrl}/gradio_api/file=${outItem.path}` : null);

        if (!outUrl) continue;

        // 4. Download final studio cutout PNG and return to browser
        const finalImgRes = await fetch(outUrl, { headers: baseHeaders });
        if (finalImgRes.ok) {
          const finalBlob = await finalImgRes.blob();
          return new Response(finalBlob, {
            status: 200,
            headers: {
              "Content-Type": "image/png",
              "X-AI-Engine": "BRIA-RMBG-2.0-Space",
              "Cache-Control": "no-store"
            }
          });
        }
      } catch (e) {
        lastError = e.message;
      }
    }

    return new Response(JSON.stringify({ error: "SPACE_API_FAILED", details: lastError }), {
      status: 502,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}