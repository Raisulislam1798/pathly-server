import 'dotenv/config';
import { MongoClient } from 'mongodb';

const client = new MongoClient(process.env.MONGODB_URI);
async function find() {
  await client.connect();
  const db = client.db('pathly');
  const users = await db.collection('user').find({ email: { $in: ['alex@techflow.com', 'sara@fingrid.com', 'nina@cloudscale.ai', 'david@healthai.com'] } }).toArray();
  users.forEach(u => console.log(u.email, u.role));
  await client.close();
}
find().catch(console.error);