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

    // Multiple studio-grade Hugging Face Spaces (BRIA RMBG-2.0, BiRefNet & RMBG-1.4)
    const spaces = [
      {
        baseUrl: "https://briaai-bria-rmbg-2-0.hf.space",
        prefix: "/gradio_api",
        fn: "image"
      },
      {
        baseUrl: "https://zhengpeng7-birefnet-demo.hf.space",
        prefix: "/gradio_api",
        fn: "image"
      },
      {
        baseUrl: "https://not-lain-background-removal.hf.space",
        prefix: "/gradio_api",
        fn: "image"
      },
      {
        baseUrl: "https://briaai-bria-rmbg-1-4.hf.space",
        prefix: "/gradio_api",
        fn: "predict"
      }
    ];

    let lastError = "Spaces busy";

    for (const space of spaces) {
      try {
        // 1. Upload image to Space
        const formData = new FormData();
        formData.append("files", new Blob([imageBuffer], { type: "image/png" }), "input.png");

        const uploadRes = await fetch(`${space.baseUrl}${space.prefix}/upload`, {
          method: "POST",
          headers: baseHeaders,
          body: formData
        });
        if (!uploadRes.ok) {
          lastError = `${space.baseUrl} Upload ${uploadRes.status}`;
          continue;
        }
        const uploadedFiles = await uploadRes.json();
        const filePath = uploadedFiles[0];

        // 2. Trigger segmentation inference
        const callRes = await fetch(`${space.baseUrl}${space.prefix}/call/${space.fn}`, {
          method: "POST",
          headers: { ...baseHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            data: [{ path: filePath, meta: { _type: "gradio.FileData" } }]
          })
        });
        if (!callRes.ok) {
          lastError = `${space.baseUrl} Call ${callRes.status}`;
          continue;
        }
        const { event_id } = await callRes.json();

        // 3. Read SSE stream for final transparent PNG
        const streamRes = await fetch(`${space.baseUrl}${space.prefix}/call/${space.fn}/${event_id}`, {
          headers: baseHeaders
        });
        const sseText = await streamRes.text();

        if (sseText.includes("event: error")) {
          lastError = `${space.baseUrl} returned event: error (Queue/GPU limit)`;
          continue;
        }

        const dataMatch = sseText.match(/event:\s*complete[\s\S]*?data:\s*(\[.*\])/);
        if (!dataMatch) {
          lastError = `${space.baseUrl} SSE incomplete`;
          continue;
        }

        const parsedData = JSON.parse(dataMatch[1]);
        const outItem = Array.isArray(parsedData[0]) ? parsedData[0][0] : parsedData[0];
        const outUrl = outItem?.url || (outItem?.path ? `${space.baseUrl}${space.prefix}/file=${outItem.path}` : null);

        if (!outUrl) continue;

        // 4. Download final studio cutout PNG
        const finalImgRes = await fetch(outUrl, { headers: baseHeaders });
        if (finalImgRes.ok) {
          const finalBlob = await finalImgRes.blob();
          return new Response(finalBlob, {
            status: 200,
            headers: {
              "Content-Type": "image/png",
              "X-AI-Engine": space.baseUrl,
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