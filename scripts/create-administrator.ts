import 'dotenv/config';
import { MongoClient } from 'mongodb';
import {
  initialiseAdministrators,
  createAdministrator
} from '../apps/api/src/services/administrators.js';

const username = process.env.BOOTSTRAP_USERNAME;
const password = process.env.BOOTSTRAP_PASSWORD;
const uri = process.env.MONGODB_URI;

if (!username || !password || !uri) {
  throw new Error('Administrator provisioning inputs are missing');
}

const mongo = new MongoClient(uri);

try {
  await mongo.connect();

  const db = mongo.db(process.env.MONGODB_DATABASE);

  await initialiseAdministrators(db);

  const account = await createAdministrator(
    db,
    username,
    password
  );

  console.log('Administrator created:', account.username);
} finally {
  await mongo.close();
}
