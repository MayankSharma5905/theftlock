-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "batteryAt" TIMESTAMP(3),
ADD COLUMN     "batteryCharging" BOOLEAN,
ADD COLUMN     "batteryLevel" INTEGER;
