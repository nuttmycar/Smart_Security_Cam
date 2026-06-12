FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache curl ffmpeg
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /app/ssc_image
EXPOSE 3000
CMD ["node", "src/server.js"]
