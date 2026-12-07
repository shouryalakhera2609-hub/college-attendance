const mongoose = require('mongoose');
const HodFacultyId = require('../models/HodFacultyId');
module.exports = async () => {
  mongoose.set('strictQuery', true);
  await mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 8000,
    ...(process.env.DATABASE_NAME ? { dbName: process.env.DATABASE_NAME } : {})
  });
  await HodFacultyId.syncIndexes();
};
