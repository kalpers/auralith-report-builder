ARG PYTHON_IMAGE=python:3.13-slim
FROM ${PYTHON_IMAGE}
RUN pip install --no-cache-dir --root-user-action=ignore fakesnow==0.14.1 cryptography==46.0.3
COPY server.py /server.py
USER nobody
ENV HOME=/tmp PYTHONUNBUFFERED=1
CMD ["python", "/server.py"]
