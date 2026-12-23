FROM docker.io/node:24-alpine AS build
LABEL author="Sourav Das"

COPY  ./package-lock.json /home/app/
COPY ./package.json /home/app/
COPY ./src /home/app/src
#COPY ./tests /home/app/tests
#COPY ./karma.conf.js /home/app/karma.conf.js
#COPY ./tsconfig.spec.json /home/app/tsconfig.spec.json
COPY ./tsconfig.json /home/app/tsconfig.json
COPY ./tsconfig.app.json /home/app/tsconfig.app.json
COPY ./angular.json /home/app/angular.json


WORKDIR /home/app/
RUN npm ci
RUN npm run build


FROM nginx:alpine
MAINTAINER "Sourav Das"

COPY nginx/mime.types /etc/nginx/mime.types
COPY nginx/templates /etc/nginx/templates
# This image keeps the nginx.conf of its base. Let its access log leave out tokens and codes too:
# $log_uri and $log_referer are defined in templates/default.conf.template.
RUN sed -i -e 's/\$request"/$request_method $log_uri $server_protocol"/' -e 's/\$http_referer/$log_referer/' /etc/nginx/nginx.conf \
    && grep -q 'log_uri' /etc/nginx/nginx.conf && grep -q 'log_referer' /etc/nginx/nginx.conf

COPY --from=build  /home/app/dist /home/static
