export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const hfToken = env.HF_API_TOKEN;
    if (!hfToken) {
      return new Response(JSON.stringify({ error: "API token missing" }), {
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

    // Call BRIA RMBG-2.0 via Hugging Face Router (Universal: People, Products, Jewelry & Logos)
    const hfResponse = await fetch(
      "https://router.huggingface.co/hf-inference/models/briaai/RMBG-2.0",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${hfToken}`,
          "Content-Type": request.headers.get("Content-Type") || "image/png"
        },
        body: imageBuffer
      }
    );

    if (!hfResponse.ok) {
      const errText = await hfResponse.text();
      return new Response(JSON.stringify({ error: "Model busy", details: errText }), {
        status: hfResponse.status,
        headers: { "Content-Type": "application/json" }
      });
    }

    const resultBlob = await hfResponse.blob();
    return new Response(resultBlob, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store"
      }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" }
    });
  }
}