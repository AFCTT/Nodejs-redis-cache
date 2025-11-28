import express from "express";
import axios from "axios";
import responseTime from "response-time";
import { createClient } from "redis";
import { v4 as uuidv4 } from "uuid";

const app = express();
app.use(responseTime());
app.use(express.json());

// Redis connection: lee host desde env (útil para Docker Compose)
const REDIS_HOST = process.env.REDIS_HOST || "localhost";
const REDIS_PORT = process.env.REDIS_PORT || 6379;
const client = createClient({ url: `redis://${REDIS_HOST}:${REDIS_PORT}` });

client.on("error", (err) => console.error("Redis Client Error", err));

const CHAR_LIST_KEY = "characters:list";   // cache list (JSON array)
const CHAR_IDS_KEY = "characters:ids";     // set/list of ids
const CHAR_KEY = (id) => `character:${id}`; // key por cada personaje

// Helper: obtener todos los personajes desde Redis (por ids)
async function getAllCharactersFromStore() {
  const ids = await client.sMembers(CHAR_IDS_KEY);
  const pipe = client.multi();
  for (const id of ids) pipe.get(CHAR_KEY(id));
  const results = await pipe.exec();
  return results.map(([err, val]) => (val ? JSON.parse(val) : null)).filter(Boolean);
}

// Helper: invalidate cache list
async function invalidateListCache() {
  await client.del(CHAR_LIST_KEY);
}

// GET /characters - primero intenta cache (CHAR_LIST_KEY), si no, intenta store, si no, fetch externo
app.get("/characters", async (req, res) => {
  try {
    // 1) cache lista
    const cached = await client.get(CHAR_LIST_KEY);
    if (cached) {
      console.log("Data retrieved from Redis cache (list)");
      return res.json(JSON.parse(cached));
    }

    // 2) intentar obtener del store por ids
    const ids = await client.sMembers(CHAR_IDS_KEY);
    if (ids && ids.length > 0) {
      const list = await getAllCharactersFromStore();
      await client.set(CHAR_LIST_KEY, JSON.stringify(list));
      return res.json(list);
    }

    // 3) fallback: fetch externo (original behavior)
    const { data } = await axios.get("https://rickandmortyapi.com/api/character");
    const results = data.results || [];
    // guardar en store (opcional)
    const pipe = client.multi();
    for (const item of results) {
      const id = item.id ?? uuidv4();
      pipe.set(CHAR_KEY(id), JSON.stringify({ ...item, id }));
      pipe.sAdd(CHAR_IDS_KEY, id.toString());
    }
    await pipe.exec();
    await client.set(CHAR_LIST_KEY, JSON.stringify(results));
    return res.json(results);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /characters/:id
app.get("/characters/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const cached = await client.get(CHAR_KEY(id));
    if (cached) return res.json(JSON.parse(cached));

    // fallback: try external API
    try {
      const { data } = await axios.get(`https://rickandmortyapi.com/api/character/${id}`);
      await client.set(CHAR_KEY(id), JSON.stringify(data));
      await client.sAdd(CHAR_IDS_KEY, id.toString());
      await invalidateListCache();
      return res.json(data);
    } catch (e) {
      return res.status(404).json({ error: "Character not found" });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /characters - crear
app.post("/characters", async (req, res) => {
  try {
    const payload = req.body;
    // validación muy simple
    if (!payload || !payload.name) {
      return res.status(400).json({ error: "name is required" });
    }
    // generar id (uuid para demo; podrías usar un increment)
    const id = payload.id ?? uuidv4();
    const character = { ...payload, id };
    await client.set(CHAR_KEY(id), JSON.stringify(character));
    await client.sAdd(CHAR_IDS_KEY, id.toString());
    await invalidateListCache();
    return res.status(201).json(character);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// PUT /characters/:id - reemplazar/actualizar completo
app.put("/characters/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const payload = req.body;
    if (!payload || !payload.name) {
      return res.status(400).json({ error: "name is required" });
    }
    // verificar existencia (opcional)
    const exists = await client.exists(CHAR_KEY(id));
    if (!exists) {
      return res.status(404).json({ error: "Character not found" });
    }
    const character = { ...payload, id };
    await client.set(CHAR_KEY(id), JSON.stringify(character));
    await client.sAdd(CHAR_IDS_KEY, id.toString());
    await invalidateListCache();
    return res.json(character);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /characters/:id
app.delete("/characters/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const exists = await client.exists(CHAR_KEY(id));
    if (!exists) return res.status(404).json({ error: "Character not found" });
    await client.del(CHAR_KEY(id));
    await client.sRem(CHAR_IDS_KEY, id.toString());
    await invalidateListCache();
    return res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

const main = async () => {
  await client.connect();
  app.listen(3000, () => {
    console.log("Server started on port 3000");
  });
};

main();