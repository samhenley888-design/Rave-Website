FROM node:24-alpine
RUN apk add --no-cache font-dejavu
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
CMD ["npm", "start"]
