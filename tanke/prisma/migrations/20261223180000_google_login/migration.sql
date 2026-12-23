-- Entrar con Google: quien se da de alta así no tiene contraseña, y googleId
-- es el identificador estable (`sub`) de su cuenta de Google.
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;
ALTER TABLE "User" ADD COLUMN "googleId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");
