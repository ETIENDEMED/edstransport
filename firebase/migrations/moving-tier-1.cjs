const {createRequire}=require('node:module');
const {isDeepStrictEqual}=require('node:util');
const fromFunctions=createRequire(require.resolve('../functions/package.json'));
const {initializeApp,deleteApp}=fromFunctions('firebase-admin/app');
const {getFirestore,FieldValue}=fromFunctions('firebase-admin/firestore');
const seed=require('../functions/moving-catalog.json');

async function migrate(db,direction){
  const catalog=db.doc('movingSettings/catalog');
  const marker=db.doc('movingSettings/tier1Seed');
  return db.runTransaction(async transaction=>{
    const [current,applied]=await transaction.getAll(catalog,marker);
    if(direction==='up'){
      if(current.exists) return 'Kept the existing moving catalog.';
      transaction.create(catalog,seed);
      transaction.set(marker,{createdAt:FieldValue.serverTimestamp()});
      return 'Seeded the moving catalog.';
    }
    if(!applied.exists) return 'No catalog seed to revert.';
    if(!isDeepStrictEqual(current.data(),seed)) return 'Kept the moving catalog because it has changed.';
    transaction.delete(catalog);
    transaction.delete(marker);
    return 'Removed the unchanged seed catalog.';
  });
}

async function main(){
  const [direction,projectId]=process.argv.slice(2);
  if(!['up','down'].includes(direction)||!projectId||!/^([a-z][a-z0-9-]{4,48}[a-z0-9])$/.test(projectId)){
    throw Error('Usage: node firebase/migrations/moving-tier-1.cjs up|down FIREBASE_PROJECT_ID');
  }
  if(process.env.FIRESTORE_EMULATOR_HOST && !projectId.startsWith('demo-')){
    throw Error('Use a demo project ID with the emulator.');
  }
  const app=initializeApp({projectId});
  try{process.stdout.write(await migrate(getFirestore(app),direction)+'\n');}
  finally{await deleteApp(app);}
}

if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});

module.exports={migrate};
