# The page at cratekeeper.eu. Runs with a read-only root filesystem; nginx only writes to /tmp.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY public /usr/share/nginx/html
USER 101
EXPOSE 8080
