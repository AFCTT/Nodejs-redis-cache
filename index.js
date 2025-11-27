import express from "express";
import axios from "axios";
import responseTime from "response-time";
import {createClient} from "redis";
const app = express();

const client = createClient({
    host: 'localhost',
    port: 6379
})

app.use(responseTime());

app.get('/characters', async(req, res) => {
    
    const reply = await client.get('characters')//con sulta a redis si tiene algo guardado
    if (reply) {
        console.log('Data retrieved from Redis cache');// si lo tiene se devulve esos characters o personajes
        return res.json(JSON.parse(reply));
    }
    const {data} = await axios.get('https://rickandmortyapi.com/api/character')// si no tiene nada guardado se hace la peticion a la api
   
    const saveResults = await client.set('characters', JSON.stringify(data))// se guarda la respuesta en redis
    console.log('Data cached in Redis:', saveResults);
   
   return res.json(data);// se devuelve la respuesta de la api
});

app.get('/characters/:id', async(req, res) => {
    const {id} = req.params;

    const reply = await client.get(id)

    if (reply) return res.json(JSON.parse(reply));
    const {data} = await axios.get(`https://rickandmortyapi.com/api/character/${id}`);

    const saveResults = await client.set(id, JSON.stringify(data));
    console.log(saveResults);
    return res.json(data);
})
const main = async() => {
    await client.connect();
    app.listen(3000, () => {
        console.log('Server started on port 3000');
    });
}

main();