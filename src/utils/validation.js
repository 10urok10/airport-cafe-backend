// Number.isInteger(1e20) === true (JS'te virgulsuz bir kayan nokta sayisi
// "tam sayi" sayilir), ama Postgres'in Int sutunu 32-bit ile sinirli
// (en fazla 2147483647). Bu kontrol olmadan, asiri buyuk bir ID/miktar
// degeri Prisma katmaninda yakalanamayan bir hataya (bizim AppError/400
// mekanizmamizin disinda, generic 500) yol aciyordu - bu yuzden her ID/
// pozitif-tam-sayi dogrulamasinda sadece Number.isInteger yeterli degil.
const POSTGRES_INT32_MAX = 2147483647;

function isValidPositiveInt(value) {
  return Number.isInteger(value) && value > 0 && value <= POSTGRES_INT32_MAX;
}

module.exports = { isValidPositiveInt, POSTGRES_INT32_MAX };
