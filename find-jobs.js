require('dotenv').config();
const { MongoClient } = require('mongodb');
const client = new MongoClient(process.env.MONGODB_URI);
async function find() {
  await client.connect();
  const db = client.db('pathly');
  const jobs = await db.collection('jobs').find({ status: { $ne: 'approved' } }).toArray();
  jobs.forEach(j => console.log(j._id.toString(), j.title, j.status));
  await client.close();
}
find().catch(console.error);