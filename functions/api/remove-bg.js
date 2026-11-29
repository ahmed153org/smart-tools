export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const hfToken = env.HF_API_TOKEN;
    if (!hfToken) {
      return new Response(JSON.stringify({ error: "HF_API_TOKEN missing in Cloudflare" }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }

    const imageBuffer = await request.arrayBuffer();
    if (!imageBuffer || imageBuffer.byteLength === 0) {
      return new Response(JSON.stringify({ error: "Empty image" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    const contentType = request.headers.get("Content-Type") || "image/png";
    const models = [
      "https://router.huggingface.co/hf-inference/models/briaai/RMBG-1.4",
      "https://router.huggingface.co/hf-inference/models/ZhengPeng7/BiRefNet",
      "https://router.huggingface.co/hf-inference/models/briaai/RMBG-2.0"
    ];

    let lastStatus = 500;
    let lastError = "";

    for (const modelUrl of models) {
      const hfResponse = await fetch(modelUrl, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${hfToken}`,
          "Content-Type": contentType
        },
        body: imageBuffer
      });

      if (hfResponse.ok) {
        const resultBlob = await hfResponse.blob();
        return new Response(resultBlob, {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "X-AI-Engine": "Cloud-Studio-AI",
            "Cache-Control": "no-store"
          }
        });
      }

      lastStatus = hfResponse.status;
      lastError = await hfResponse.text();
    }

    return new Response(JSON.stringify({ error: "All cloud models busy", details: lastError }), {
      status: lastStatus,
      headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}