const {HttpsError}=require('firebase-functions/v2/https');

const providers=new Set(['google.com','apple.com','facebook.com','phone']);
function requireCustomerAccess(auth) {
  if(auth.token.email_verified!==true && !providers.has(auth.token.firebase?.sign_in_provider)) {
    throw new HttpsError('permission-denied','Verify your email before continuing.');
  }
}
module.exports={requireCustomerAccess};
